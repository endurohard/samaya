"""Перенос результатов проверки из журнала в отчёт, без доступа к сессии и без действий в Direct."""
import argparse
from datetime import datetime
import json
from pathlib import Path
import re
import subprocess
import time

UNIT = 'samaya-ig-unread.service'
STATUS = {'web-confirmed': 'confirmed', 'already': 'already', 'unconfirmed': 'unconfirmed',
          'give-up': 'failed', 'changed': 'changed',
          'incoming-unread': 'incoming_unread', 'incoming-read': 'incoming_read',
          'incoming-unknown': 'incoming_unknown'}
LINE = re.compile(r'(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) ([a-z-]+) ([0-9a-f]{10})')


def events(lines):
    out = []
    for line in lines:
        row = json.loads(line)
        if row.get('_SYSTEMD_UNIT') != UNIT or row.get('_COMM') != 'docker':
            continue
        match = LINE.fullmatch(str(row.get('MESSAGE', '')))
        if match and match[2] in STATUS:
            datetime.strptime(match[1], '%Y-%m-%dT%H:%M:%S.%fZ')
            out.append(dict(stamp=match[1], key=match[3], status=STATUS[match[2]]))
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true')
    apply = parser.parse_args().apply
    checkpoint = Path('/var/lib/ig-unread-report/since')
    now = int(time.time())
    since = min(now, int(checkpoint.read_text()))-300 if checkpoint.exists() else now-86400
    # --grep завершает journalctl с кодом 1 даже в штатной ситуации без новых ответов.
    raw = subprocess.check_output(['/usr/bin/journalctl', '-q', '--no-pager', '-u', UNIT,
        '--since=@'+str(since), '-o', 'json', '--output-fields=MESSAGE,_COMM,_SYSTEMD_UNIT',
        '_COMM=docker'], text=True, timeout=20)
    rows = events(raw.splitlines())
    print('Событий:', len(rows))
    if not apply:
        return
    sql = Path(__file__).with_name('import.sql').read_text()
    for i in range(0,len(rows),150):
        subprocess.run(['/usr/bin/docker','exec','-i','samaya-postgres','psql','-X','-q',
                        '-U','samaya','-d','samaya','-v','ON_ERROR_STOP=1',
                        '-v','events='+json.dumps(rows[i:i+150]),'-f','-'],
                       input=sql, text=True, check=True, timeout=15)
    tmp = checkpoint.with_suffix('.tmp')
    tmp.write_text(str(now))
    tmp.replace(checkpoint)


if __name__ == '__main__':
    main()
