import json
import unittest
from unittest.mock import patch

import httpx
from starlette.applications import Starlette
from starlette.routing import Route

from workshop.assistant import coach
from workshop.assistant import design


def sample_plan():
    factor = dict.fromkeys(design.FACTORS, '示例')
    factor['sources'] = ['mood']
    return dict(**dict.fromkeys(design.FIELDS, '研究'), factors=[factor], sources=['bars'])


class Ideas(unittest.TestCase):
    def test_revision_uses_selected_draft_only(self):
        data = coach.design_payload({'idea':'改成行业内比较', 'previous':sample_plan(),
                                     'history':[{'question':'ignored'}], 'image':'ignored'})
        self.assertEqual(data['response_format']['type'],'json_object')
        self.assertEqual(len(data['messages']),3)
        self.assertIn('示例',data['messages'][1]['content'])
        self.assertNotIn('ignored',str(data))
        self.assertEqual(data['messages'][-1]['content'],'改成行业内比较')

    def test_bad_drafts_are_not_rendered(self):
        for patch in [{'sources':['invented']},{'factors':[]},{'outcome':None},
                      {'measure':''},{'factors':[{}]},{'question':'x'*501}]:
            with self.assertRaises(ValueError):
                design.normalize(sample_plan() | patch)
        for idea in (' ',None,'x'*1601):
            with self.assertRaises(ValueError):
                design.design_payload({'idea':idea})
        self.assertEqual(design.normalize(sample_plan() | {'script':'ignored'}),sample_plan())


class Admission(unittest.TestCase):
    def test_sliding_window_and_busy(self):
        limit = coach.Quota()
        with patch.object(coach.time, 'monotonic', return_value=0):
            self.assertIsNone(limit.reserve())
            self.assertIsNone(limit.reserve())
            self.assertIn('两个', limit.reserve())
            limit.active = 0
            for _ in range(8):
                self.assertIsNone(limit.reserve())
                limit.active -= 1
            self.assertIn('10 次', limit.reserve())
        with patch.object(coach.time, 'monotonic', return_value=60):
            self.assertIsNone(limit.reserve())

    def test_conversation_and_image(self):
        image = 'data:image/jpeg;base64,/9j/2Q=='
        data = coach.payload({'question':'解释', 'image':image, 'context':'示例',
                              'history':[{'question':'一', 'answer':'二'}]})
        self.assertEqual([m['role'] for m in data['messages']], ['system', 'user', 'assistant', 'user'])
        parts = data['messages'][-1]['content']
        self.assertIn('示例', parts[0]['text'])
        self.assertEqual(parts[1]['image_url']['url'], image)
        self.assertIsInstance(coach.payload({'question':'解释'})['messages'][-1]['content'], str)
        self.assertTrue(coach.payload({'image':image})['messages'][-1]['content'][0]['text'])

    def test_reject_invalid_materials(self):
        for bad in [None, {}, {'question':'x'*2001}, {'image':'https://example.com'},
                    {'image':'data:image/jpeg;base64,AAA'}, {'question':'问','history':[{}]*5},
                    {'question':'问','context':7}]:
            with self.assertRaises(ValueError):
                coach.payload(bad)


class ChatAPI(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        app = Starlette(routes=[Route(path, coach.chat, methods=['POST']) for path in ('/api/chat','/api/design')])
        base = 'http://127.0.0.1:8765'
        self.client = httpx.AsyncClient(base_url=base, headers={'origin':base}, transport=httpx.ASGITransport(app))
        self.addAsyncCleanup(self.client.aclose)
        self.enterContext(patch.dict('os.environ', WORKSHOP_PORT='8765'))
        self.enterContext(patch.object(coach, 'quota', coach.Quota()))
        self.token = self.enterContext(patch.object(coach, 'key', return_value='placeholder'))

    async def test_local_and_limits(self):
        for headers, status in [({'origin':'https://example.com'},403), ({'content-type':'text/plain'},415)]:
            r = await self.client.post('/api/chat',json={'question':'q'},headers=headers)
            self.assertEqual(r.status_code,status)
        with patch.object(coach,'MAX_BODY',2):
            r = await self.client.post('/api/chat',json={'question':'q'})
            self.assertEqual(r.status_code,413)
        self.token.return_value=''
        r = await self.client.post('/api/chat',json={'question':'q'})
        self.assertEqual(r.status_code,503)
        self.assertEqual(len(coach.quota.recent),0)
        self.token.return_value='placeholder'
        coach.quota.active = 2
        r = await self.client.post('/api/chat',json={'question':'q'})
        self.assertEqual(r.status_code,429)

    async def simulate(self, status, text):
        def handler(request):
            self.assertEqual(str(request.url), coach.ENDPOINT)
            self.assertNotIn('placeholder', request.content.decode())
            return httpx.Response(status, text=text)
        upstream = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch.object(httpx,'AsyncClient',return_value=upstream):
            r = await self.client.post('/api/chat',json={'question':'q'})
        self.assertEqual(coach.quota.active,0)
        self.assertNotIn('placeholder', r.text)
        return [json.loads(line) for line in r.text.splitlines()]

    async def test_sse_text_only(self):
        frames = await self.simulate(200, ': keep-alive\n\ndata: {"choices":[{"delta":{"content":"你好","reasoning_content":"placeholder"}}]}\n\ndata: [DONE]\n')
        self.assertEqual(frames, [{'text':'你好'},{'done':True}])

    async def test_failures_release_slot(self):
        for code,body in [(402,'placeholder'),(302,'placeholder'),(200,'data: invalid\n'),(200,'')]:
            self.assertIn('error',(await self.simulate(code,body))[0])

    async def test_design_validates_stream_and_shares_quota(self):
        for text in [json.dumps(sample_plan()),'{bad']:
            async def stream(body, token):
                yield coach.packet(text=text[:4])
                yield coach.packet(text=text[4:])
                yield coach.packet(done=True)
            with patch.object(coach, 'answer', stream):
                r = await self.client.post('/api/design',json={'idea':'解释一种现象'})
            self.assertEqual(coach.quota.active,0)
            if text == '{bad':
                self.assertIn('error', r.json())
            else:
                self.assertEqual(r.json()['plan'],sample_plan())
        self.assertEqual(len(coach.quota.recent),2)
        self.assertEqual((await self.client.post('/api/design',json={'idea':''})).status_code,400)
        coach.quota.active = 2
        self.assertEqual((await self.client.post('/api/design',json={'idea':'问'})).status_code,429)
