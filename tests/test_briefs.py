from contextlib import closing
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest
from unittest.mock import patch, AsyncMock

import httpx
import requests

from workshop import briefs
from workshop.assistant import coach
from workshop.server import app


def news(text='示例报道', time='2026-12-11 11:59:00', name='新浪财经'):
    return dict(text=text, time=time, source=name, url='https://example.org')


class BriefTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.enterContext(patch.object(briefs, 'DB', Path(folder.name)/'test.sqlite'))
        self.now = datetime(2026, 12, 11, 12)
        self.enterContext(patch.object(briefs, 'clock', side_effect=lambda: self.now))
        self.enterContext(patch.object(coach, 'key', return_value=''))

    def test_future_stale_and_broken_source(self):
        with patch.object(briefs.feeds, 'flashes', return_value=[
            news(), news(time='2026-12-11 12:00:01'), news(time='2026-12-10 08:00:00'),
            news(time='bad')]):
            rows, status = briefs.collect('新浪财经')
        self.assertEqual(status['count'], 1)
        self.assertEqual(rows[0]['seen'], '2026-12-11 12:00:00')
        with patch.object(briefs, 'reports', side_effect=requests.Timeout()):
            self.assertEqual(briefs.collect(briefs.REPORTS)[1]['state'], '获取失败')

    def test_daily_report_and_links(self):
        with patch.object(briefs.requests, 'get') as request:
            request.return_value.json.return_value = {'data': [
                dict(title='<b>科技</b>', publishDate='2026-12-11 00:00:00.000', infoCode='AP202612110000001234', orgSName='机构'),
                dict(title='未来', publishDate='2026-12-12', infoCode='AP202612120000001234'),
                dict(title='坏链接', publishDate='2026-12-11', infoCode='javascript:x')]}
            rows, _ = briefs.collect(briefs.REPORTS)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]['time'], '2026-12-11')
            self.assertEqual(rows[0]['org'], '机构')
            self.assertEqual(rows[0]['text'], '科技')

    def test_duplicates_denial_and_unsupported_claims(self):
        items = briefs.merge([news('网传某消息'), news('网传某消息。', name='东方财富'), news('澄清网传消息')])
        self.assertEqual([r['label'] for r in items], ['传闻待核实', '澄清或否认'])
        self.assertEqual(len(items[0]['links']), 2)
        group = dict(topic='说明', summary='已证实', refs=[1,1])
        valid = briefs.validate([group, dict(group, refs=[3]), dict(group, refs=[2], summary='买入'),
                                 dict(group, refs=[True])], items)
        self.assertEqual(len(valid), 1)
        self.assertNotIn('已证实', valid[0]['summary'])
        self.assertEqual(valid[0]['refs'], [1])

    async def test_three_days_cutoff_excludes_late_report_and_future_digest(self):
        briefs.configure(dict(enabled=True, retain=True))
        # Simulated notices carry the same publication date. The later one arrived after noon.
        with patch.object(briefs.feeds, 'flashes', return_value=[news()]), patch.object(briefs,'reports',return_value=[]):
            first = await briefs.generate()
        self.assertEqual(first['groups'], [])
        self.now = datetime(2026,12,11,15,31)
        with patch.object(briefs.feeds, 'flashes', return_value=[]), patch.object(
                briefs, 'reports', return_value=[news('稍后才出现的标题', '2026-12-11', briefs.REPORTS)]):
            late = await briefs.generate(True)
        self.now = datetime(2026,12,14,12)
        with patch.object(briefs,'gather',side_effect=AssertionError('no refetch')):
            past = briefs.archive(datetime(2026,12,11,12))
        self.assertEqual(past['brief'], first)
        self.assertEqual(past['history'], [first['finished']])
        self.assertNotIn('稍后', str(past))
        self.assertEqual(briefs.archive(self.now)['brief'], late)
        self.assertIsNone(briefs.archive(datetime(2026,12,11,11,59,59))['brief'])

    async def test_slot_lock_and_manual_cooldown(self):
        self.assertIsNone(await briefs.generate(True))
        self.now = datetime(2026,12,11,15,30)
        with patch.object(briefs.feeds, 'flashes', return_value=[news()]), patch.object(briefs,'reports',return_value=[]), patch.object(
                briefs, 'digest', new=AsyncMock(return_value=([], '模拟'))) as model:
            self.assertIsNotNone(await briefs.generate(True))
            self.assertIsNone(await briefs.generate(True))
            with self.assertRaises(briefs.Busy):
                await briefs.generate()
            self.assertEqual(model.await_count, 1)
        with closing(briefs.connect()) as conn:
            conn.execute('BEGIN IMMEDIATE')
            with self.assertRaises(briefs.Busy):
                await briefs.generate()

    async def test_manual_after_cutoff_satisfies_same_day_schedule(self):
        self.now = datetime(2026,12,11,15,31)
        with patch.object(briefs.feeds, 'flashes', return_value=[news()]), patch.object(briefs,'reports',return_value=[]):
            await briefs.generate()
        self.now = datetime(2026,12,11,15,32)
        with patch.object(briefs, 'gather', side_effect=AssertionError('duplicate')):
            self.assertIsNone(await briefs.generate(True))

    async def test_api_origin_and_missing_sources(self):
        base = 'http://127.0.0.1:8765'
        async with httpx.AsyncClient(base_url=base, transport=httpx.ASGITransport(app)) as client:
            self.assertEqual((await client.post('/api/briefs', json={})).status_code,403)
            self.assertEqual((await client.get('/api/briefs?until=bad')).status_code,400)
            with patch.object(briefs,'gather',return_value=([],[])):
                result = await client.post('/api/briefs', json={}, headers={'origin':base})
                self.assertEqual(result.status_code,503)
            self.assertEqual((await client.get('/api/briefs')).json()['history'],[])

    async def test_model_prompt_boundary_and_invalid_response(self):
        async def fake(body, token):
            materials = json.loads(body['messages'][-1]['content'])
            self.assertEqual(len(materials), 1)
            self.assertEqual(len(materials[0][-1]),130)
            self.assertNotIn('example.org',str(materials))
            yield coach.packet(text='invalid json')
            yield coach.packet(done=True)
        with patch.object(coach,'key',return_value='stub'), patch.object(coach,'answer',fake), patch.object(coach,'quota',coach.Quota()):
            groups, status = await briefs.digest(briefs.merge([news('例'*500)]))
            self.assertFalse(groups)
            self.assertIn('没有返回',status)
            self.assertEqual(coach.quota.active,0)

    async def test_service_keeps_latest_in_memory_and_respects_restart(self):
        service = briefs.Collector()
        self.assertEqual(await service.tick(), 60)
        self.now = datetime(2026,12,11,16,0)
        with patch.object(briefs.feeds,'flashes',return_value=[news()]), patch.object(briefs,'reports',return_value=[]), patch.object(
                briefs, 'digest', new=AsyncMock(return_value=([], '模拟'))) as model:
            await service.tick()
            current = service.read()['brief']
            self.assertFalse(current['retained'])
            self.assertIsNone(service.read(self.now)['brief'])
            self.assertEqual(service.read()['history'],[])
            self.assertNotIn('示例报道'.encode(),briefs.DB.read_bytes())
            restarted = briefs.Collector()
            await restarted.tick()
            self.assertIsNone(restarted.read()['brief'])
            self.assertEqual(model.await_count,1)

    async def test_scheduler_settings_and_errors(self):
        service = briefs.Collector()
        self.now = datetime(2026,12,11,15,30)
        with patch.object(briefs,'gather',return_value=([],[])) as gather:
            briefs.configure(dict(enabled=False, retain=False))
            await service.tick()
            gather.assert_not_called()
            briefs.configure(dict(enabled=True,retain=False))
            self.assertEqual(await service.tick(),600)
            self.assertIn('没有可用材料',service.error)
        base = 'http://127.0.0.1:8765'
        async with httpx.AsyncClient(base_url=base, transport=httpx.ASGITransport(app)) as client:
            path='/api/briefs/settings'
            self.assertEqual((await client.post(path,json={})).status_code,403)
            bad=await client.post(path,json={'retain':1,'enabled':False},headers={'origin':base})
            self.assertEqual(bad.status_code,400)
            valid=await client.post(path,json={'retain':True,'enabled':False},headers={'origin':base})
            self.assertTrue(valid.json()['retain'])
            self.assertFalse(valid.json()['enabled'])
