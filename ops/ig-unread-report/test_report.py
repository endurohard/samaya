import hashlib
import json
import os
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

        incoming = [line('incoming-'+kind+' 0123456789') for kind in ('unread','read','unknown')]
        self.assertEqual([e['status'] for e in report.events(incoming)],
                         ['incoming_unread','incoming_read','incoming_unknown'])

    def test_postgres(self):
        path = Path(__file__).resolve().parent
        c = '00000000-0000-0000-0000-000000000001'
        def event(mid, status='confirmed', minute='00'):
            raw = json.dumps([c, 'thread', mid], separators=(',', ':')).encode()
            return dict(key=hashlib.sha256(raw).hexdigest()[:10], status=status,
                        stamp='2026-12-23T12:'+minute+':20.000Z')
        data = [event('bot'), event('bot', 'failed', '01'), event('staff'), event('outdated'),
                event('other'), event('manual'), event('in'), event('existing', 'already'),
                event('visible','incoming_unread'), event('hidden','incoming_read'),
                event('missing','incoming_unknown'), event('bot','incoming_read','01'),
                event('bot','incoming_unread','00')]
        sql = '''BEGIN;
        DO $$ BEGIN IF current_database()<>'samaya_report_test' OR inet_server_addr() IS NOT NULL OR current_setting('port')<>'55317' THEN RAISE EXCEPTION 'unsafe'; END IF; END $$;
        CREATE SCHEMA instagram;
        CREATE TABLE instagram.messages(ig_id text PRIMARY KEY,company_id uuid,thread_id text,sent_at timestamptz,from_me boolean,author_id uuid,author_name text);
        INSERT INTO instagram.messages SELECT mid,'00000000-0000-0000-0000-000000000001','thread','2026-12-23T12:00:00Z',mid<>'in',null,CASE WHEN mid='manual' THEN 'Сотрудник' ELSE 'Ассистент' END FROM unnest(array['bot','staff','other','outdated','existing','in','manual','visible','hidden','missing']) mid;
        UPDATE instagram.messages SET company_id=gen_random_uuid() WHERE ig_id='other';
        UPDATE instagram.messages SET author_id=gen_random_uuid() WHERE ig_id='staff';
        UPDATE instagram.messages SET sent_at=sent_at-interval '2 days' WHERE ig_id='outdated';
        ''' + (path.parents[1]/'database/migrations/095_instagram_assistant_unread.sql').read_text()
        sql += (path.parents[1]/'database/migrations/096_instagram_assistant_incoming.sql').read_text()
        load = (path/'import.sql').read_text()
        sql += "SET LOCAL TIME ZONE 'UTC';" + load
        snapshot = """SELECT ig_id,status,checked_at::time FROM instagram.assistant_unread_results ORDER BY ig_id;
          SELECT ig_id,status,checked_at::time FROM instagram.assistant_incoming_results ORDER BY ig_id;"""
        sql += snapshot
        # Следующая пачка меняет наблюдение, но не подтверждение. Повтор старой пачки безопасен.
        later = [event('bot','incoming_unknown','02'), event('bot','failed','03'),
                 event('existing','incoming_read','01'), event('visible','already')]
        sql += load.replace(":'events'", ":'later'") + load
        # Позднее эхо заменяет временный идентификатор уже проверенного сообщения.
        sql += "UPDATE instagram.messages SET ig_id='echo' WHERE ig_id='bot';"
        sql += snapshot + 'ROLLBACK;'
        args = ['psql','-X','-Atq','-h',os.getenv('REPORT_PG_SOCKET', str(Path.home()/'.hermes/cache/scratch/reportpg')),'-p','55317','-d','samaya_report_test','-v','ON_ERROR_STOP=1','-v','events='+json.dumps(data)]
        out=subprocess.check_output(args+['-v','later='+json.dumps(later)],input=sql,text=True)
        rest = ['hidden|incoming_read|12:00:20','missing|incoming_unknown|12:00:20','visible|incoming_unread|12:00:20']
        self.assertEqual(out.strip().splitlines(), [
            'bot|confirmed|12:00:20','existing|already|12:00:20','bot|incoming_read|12:01:20', *rest,
            'echo|confirmed|12:00:20','existing|already|12:00:20','visible|already|12:00:20',
            'echo|incoming_unknown|12:02:20','existing|incoming_read|12:01:20', *rest])
