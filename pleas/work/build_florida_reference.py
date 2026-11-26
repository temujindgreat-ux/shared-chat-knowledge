import collections
import csv
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parent
names_path = root / 'florida-grfn-2026.txt'
codes_path = root / 'florida-grfc-2026.txt'
with names_path.open(encoding='utf-8-sig', newline='') as file:
    names = list(csv.DictReader(file, delimiter='|'))
counties = {r['COUNTYFP']: {'fips': r['COUNTYFP'], 'name': r['NAME'], 'fullName': r['NAMELSAD']}
            for r in names if r['MTFCC'] == 'G4020'}
places = {r['GEOFP']: {'fips': r['GEOFP'], 'name': r['NAME'], 'fullName': r['NAMELSAD'],
                      'kind': 'municipality' if r['MTFCC'] == 'G4110' else 'census-designated place',
                      'class': r['CLASSFP']}
          for r in names if r['MTFCC'] in {'G4110', 'G4210'}}
land = collections.defaultdict(collections.Counter)
blocks = 0
with codes_path.open(encoding='utf-8-sig', newline='') as file:
    for row in csv.DictReader(file, delimiter='|'):
        blocks += 1
        place, county = row['PLACEFP'], row['CURCOUNTY']
        if place in places:
            assert county in counties, county
            land[place][county] += int(row['AREALAND'])
for code, place in places.items():
    place['countyFips'] = sorted(land[code])
    place['largestLandCounty'] = land[code].most_common(1)[0][0] if land[code] else None
    assert place['countyFips'], place
output = {'sourceYear': 2026, 'counties': list(counties.values()), 'places': list(places.values()),
          'hashes': {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (names_path, codes_path)}}
(root / 'florida-geography-reference.json').write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding='utf-8')
multicounty = [{**p, 'counties': [counties[c]['name'] for c in p['countyFips']]}
               for p in places.values() if len(p['countyFips']) > 1]
duplicates = collections.Counter(p['name'] for p in places.values())
print(json.dumps({'counties': len(counties), 'places': len(places),
                  'kinds': dict(collections.Counter(p['kind'] for p in places.values())),
                  'blocksChecked': blocks, 'multipleCounties': multicounty,
                  'duplicateNames': {name: n for name, n in duplicates.items() if n > 1}}, indent=2))
