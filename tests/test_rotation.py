import unittest
from unittest.mock import patch

from workshop.strategy import radar
from workshop.strategy import rotation
from test_radar import row


class Rotation(unittest.TestCase):
    def test_rank_all_select_some(self):
        days = [1, 2, 3]
        daily = {d: [row(i * 10 + d, f'组{i}') for i in range(9)] for d in days}
        daily[3].extend([row(3, '组0'), row(100, '单日')])
        all_rows = radar.ranking(days, daily)
        self.assertEqual(len(all_rows), 10)
        self.assertEqual(all_rows[0]['name'], '组0')
        self.assertEqual(all_rows[0]['score'], 15)
        self.assertTrue(all_rows[-1]['excluded'])
        for limit in (3, 5, 8):
            self.assertEqual(len(radar.rank(days, daily, [], limit)), limit)

    def test_no_gap_crossing_or_future_contribution(self):
        days = list(range(7))
        daily = {d: [row(d)] for d in days if d != 2}
        first = radar.roll(days[:-1], daily, 3)
        self.assertIsNone(first[0]['rows'][0]['delta'])
        daily[6].append(row(70, '新组'))
        frames = radar.roll(days, daily, 3)
        self.assertEqual([x['date'] for x in frames], [6])
        current, new = frames[0]['rows']
        self.assertEqual(current['delta'], 0)
        self.assertEqual(new['delta'], new['score'])
        for item in (current, new):
            a, b, c = item['changes']
            self.assertEqual(item['delta'], a + b * 2 + c)

    def test_old_leader_and_new_members_are_independent(self):
        days = list(range(13))
        daily = {d: [row(1 if d < 5 else 2 + d)] for d in days}
        daily[11] = [row(77, '其他行业')]
        daily[12] = [row(1), row(88)]
        with patch.object(rotation, 'follow', return_value={}):
            old = rotation.cycles(days, daily, 3, None)['rows'][0]
            self.assertEqual(old['leader']['chain'], 5)
            self.assertEqual(old['reappeared'], [12])
            self.assertEqual(old['fresh'], ['标的88'])
            self.assertEqual(old['state'], '重新出现')
            for d in days[-3:]:
                daily[d] = [row(77, '其他行业')]
            other = rotation.cycles(days, daily, 3, None)['rows'][0]
            self.assertEqual(old['leader'], other['leader'])
            self.assertEqual(other['state'], '暂未回流')

    def test_earlier_failure_keeps_recent_frames(self):
        days = [f'2026-12-{i:02}' for i in range(1, 8)]
        def fetch(day, kind, now):
            if day == days[1]:
                raise ValueError('missing')
            return [row(1)], []
        with patch.dict(radar.HISTORY, clear=True), patch.object(
                radar.feeds, 'index_history', return_value={'rows': [dict(date=d) for d in days]}), patch.object(
                radar, 'expected', return_value=days[-1]), patch.object(radar, 'pool', side_effect=fetch):
            result = radar.rotation(3)
        self.assertTrue(result['gap'])
        self.assertEqual([r['date'] for r in result['frames']], days[-2:])
