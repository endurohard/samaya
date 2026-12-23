import hashlib
import json
from pathlib import Path
import subprocess
import unittest
import report


class Report(unittest.TestCase):
    def test_journal(self):
        def line(msg, unit='samaya-ig-unread.service'):
            return json.dumps({'MESSAGE': '2026-12-23T12:00:00.123Z '+msg,
                               '_COMM': 'docker', '_SYSTEMD_UNIT': unit})
        lines = [line('verified 0123456789'), line('web-confirmed 0123456789'),
                 line('already 0123456789', 'other.service'), line('web-confirmed 0123456789 extra'),
                 line('heartbeat'), line('give-up not-a-key')]
        self.assertEqual(report.events(lines), [{'stamp': '2026-12-23T12:00:00.123Z',
                                                 'key': '0123456789', 'status': 'confirmed'}])

    def test_postgres(self):
        path = Path(__file__).resolve().parent
        c = '00000000-0000-0000-0000-000000000001'
        def event(mid, status='confirmed', minute='00'):
            raw = json.dumps([c, 'thread', mid], separators=(',', ':')).encode()
            return dict(key=hashlib.sha256(raw).hexdigest()[:10], status=status,
                        stamp='2026-12-23T12:'+minute+':20.000Z')
        data = [event('bot'), event('bot', 'failed', '01'), event('staff'), event('outdated'),
                event('other'), event('manual'), event('in'), event('existing', 'already')]
        sql = '''BEGIN;
        DO $$ BEGIN IF current_database()<>'samaya_report_test' OR inet_server_addr() IS NOT NULL OR current_setting('port')<>'55317' THEN RAISE EXCEPTION 'unsafe'; END IF; END $$;
        CREATE SCHEMA instagram;
        CREATE TABLE instagram.messages(ig_id text PRIMARY KEY,company_id uuid,thread_id text,sent_at timestamptz,from_me boolean,author_id uuid,author_name text);
        INSERT INTO instagram.messages SELECT mid,'00000000-0000-0000-0000-000000000001','thread','2026-12-23T12:00:00Z',mid<>'in',null,CASE WHEN mid='manual' THEN 'Сотрудник' ELSE 'Ассистент' END FROM unnest(array['bot','staff','other','outdated','existing','in','manual']) mid;
        UPDATE instagram.messages SET company_id=gen_random_uuid() WHERE ig_id='other';
        UPDATE instagram.messages SET author_id=gen_random_uuid() WHERE ig_id='staff';
        UPDATE instagram.messages SET sent_at=sent_at-interval '2 days' WHERE ig_id='outdated';
        ''' + (path.parents[1]/'database/migrations/095_instagram_assistant_unread.sql').read_text()
        sql += (path/'import.sql').read_text()*2
        snapshot = 'SELECT ig_id,status FROM instagram.assistant_unread_results ORDER BY ig_id;'
        sql += snapshot
        # Позднее эхо заменяет временный идентификатор уже проверенного сообщения.
        sql += "UPDATE instagram.messages SET ig_id='echo' WHERE ig_id='bot';"
        sql += snapshot + 'ROLLBACK;'
        args = ['psql','-X','-Atq','-h',str(Path.home()/'.hermes/cache/scratch/reportpg'),'-p','55317','-d','samaya_report_test','-v','ON_ERROR_STOP=1','-v','events='+json.dumps(data)]
        out=subprocess.check_output(args,input=sql,text=True)
        self.assertEqual(out.strip().splitlines(), ['bot|confirmed','existing|already',
                                                   'echo|confirmed','existing|already'])
