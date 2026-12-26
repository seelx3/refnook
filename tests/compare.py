"""ブラウザが書き出した.purを、別実装(pureref2.py)で読み直して元ファイルと比べる。

python tests/compare.py <pur-2-file-formatのフォルダ> <出力フォルダ>
"""
import hashlib
import sys
from pathlib import Path

REFERENCE, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, str(REFERENCE))
from pureref2 import PurFile, decode_variant  # noqa: E402

PRAGMAS = {'user_version': 200101, 'application_id': 940753918, 'page_size': 4096, 'auto_vacuum': 1, 'encoding': 'UTF-8'}
SCHEMA_OK = {'unknown_tables': [], 'unknown_columns': {}, 'missing_columns': {}}


def typed_rows(pur, table):
    """値だけでなくSQLiteの格納型も比べる。"""
    result = {}
    for row in pur.rows(table):
        types = pur.query('SELECT ' + ','.join(f'typeof({c})' for c in row) + f' FROM {table} WHERE id=?', row['id'])[0]
        result[row['id']] = {c: (t, v) for (c, v), t in zip(row.items(), types)}
    return result


def structure(pur):
    problems = []
    if not pur.header['checksum_valid']:
        problems.append('checksum')
    if [r[0] for r in pur.query('PRAGMA integrity_check')] != ['ok']:
        problems.append('integrity_check')
    if pur.schema_report() != SCHEMA_OK:
        problems.append(f'schema {pur.schema_report()}')
    if pur.pragmas() != PRAGMAS:
        problems.append(f'pragma {pur.pragmas()}')
    for row in pur.rows('images'):
        if row['data'] is not None and hashlib.md5(row['data']).hexdigest() != row['checksum']:
            problems.append(f'image {row["id"]} checksum')
    return problems


def compare(before, after):
    problems, renumbered = [], 0
    for table in before.TABLES:
        a, b = typed_rows(before, table), typed_rows(after, table)
        if a.keys() != b.keys():
            problems.append(f'{table}: id {sorted(a)} -> {sorted(b)}')
            continue
        for id_, row in a.items():
            for column, old in row.items():
                new = b[id_][column]
                if old == new:
                    continue
                if table == 'items' and column in ('z', 'sort_order'):
                    renumbered += 1  # 順序そのものは下で比べる
                elif table == 'metadata' and column in ('last_load_checksum', 'saved'):
                    pass  # 保存のたびに変わる欄
                elif table == 'metadata' and old[1] is None and column in ('horizontal_scroll', 'vertical_scroll', 'view_transform', 'application_version'):
                    pass  # 空のシーンだけNULL。既定値で埋める
                else:
                    problems.append(f'{table} {id_}.{column}: {old!r:.120} -> {new!r:.120}')

    def ranks(pur):
        def rational(row):
            value = decode_variant(row['sort_order'])
            return value['numerator'] / value['denominator']
        rows = pur.rows('items')
        return ([r['id'] for r in sorted(rows, key=lambda r: (r['z'], r['id']))],
                [r['id'] for r in sorted(rows, key=lambda r: (r['parent'], rational(r), r['id']))])
    if ranks(before) != ranks(after):
        problems.append('重ね順または並び順が変わった')
    if (before.header['thumbnail'] or b'') != after.header['thumbnail']:
        problems.append('thumbnail')
    if before.header['application_version'] != after.header['application_version']:
        problems.append('application_version')
    return problems, renumbered


failed = 0
samples = sorted(REFERENCE.rglob('*.pur'))
for path in samples:
    name = path.relative_to(REFERENCE).as_posix()
    after = PurFile.read(OUT / name.replace('/', '__'))
    problems, renumbered = compare(PurFile.read(path), after)
    problems += structure(after)
    failed += bool(problems)
    print('NG' if problems else 'OK', name, f'(番号の振り直し {renumbered})' if renumbered else '')
    for p in problems:
        print('     ', p)

new = PurFile.read(OUT / '_new.pur')
problems = structure(new)
data = new.inspect()
strokes = decode_variant(new.rows('items_drawings')[0]['strokes'])['strokes']
for label, ok in {
    '件数': [len(data[t]) for t in ('images', 'items', 'items_images', 'items_notes', 'items_groups', 'items_drawings')] == [2, 7, 3, 1, 2, 1],
    '名前': data['items'][0]['name'] == '外側 😀',
    '画像の出所': data['images'][0]['source'] == 'C:/画像/赤.png',
    '線': [(s['width'], s['rgba16']) for s in strokes] == [(5, [46 * 257, 132 * 257, 170 * 257, 200 * 257]), (3, [240 * 257, 100 * 257, 35 * 257, 65535])],
    '行列': data['items'][2]['transform']['value'] == [0, 1.5, 0, -0.75, 0, 0, -75, 30, 1],
}.items():
    if not ok:
        problems.append(label)
failed += bool(problems)
print('NG' if problems else 'OK', '新規作成', *problems)
print(f'{len(samples) + 1 - failed}/{len(samples) + 1} 合格')
sys.exit(bool(failed))
