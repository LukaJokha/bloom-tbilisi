"""Check catalog integrity, source fidelity and every published local asset."""
import json
import pathlib
import re
from collections import Counter
from bs4 import BeautifulSoup
from PIL import Image
from urllib.parse import urlsplit

root = pathlib.Path(__file__).resolve().parents[1]
dist = root / 'dist'
catalog = json.loads((dist / 'catalog.json').read_text(encoding='utf-8'))
products = catalog['products']
assert products and len({p['id'] for p in products}) == len(products), 'Duplicate/empty catalog'
categories = {c['id'] for c in catalog['categories']}
for p in products:
    assert p['name'] and p['categories'] and set(p['categories']) <= categories
    assert isinstance(p['price'], int) and p['price'] > 0, p['id']
    assert isinstance(p['available'], bool)
    assert p['woltUrl'].startswith(catalog['store']['woltUrl'] + '/')
    assert p['woltUrl'].endswith('-itemid-' + p['id']), 'Wrong product link: ' + p['id']
    if p['originalPrice'] is not None:
        assert p['originalPrice'] > p['price'], p['id']
    with Image.open(dist / p['image']) as image:
        image.verify()

js_data = (dist / 'catalog-data.js').read_text(encoding='utf-8')
assert json.loads(js_data.removeprefix('window.BLOOM_CATALOG = ').rstrip(';\n')) == catalog
soup = BeautifulSoup((dist / 'index.html').read_text(encoding='utf-8'), 'html.parser')
ids = [node['id'] for node in soup.select('[id]')]
assert not [item for item, count in Counter(ids).items() if count > 1], 'Duplicate HTML IDs'
assert len(soup.select('#budget option')) == 5
for element in soup.select('[src], link[href]'):
    relative = element.get('src') or element.get('href')
    if not relative.startswith(('http', '#', 'data:')):
        assert (dist / urlsplit(relative).path).is_file(), relative
for stylesheet in [dist / 'styles.css', dist / 'assets/fonts.css']:
    for relative in re.findall(r'url\([\'\"]?([^\)\'\"]+)', stylesheet.read_text(encoding='utf-8')):
        assert (stylesheet.parent / relative).is_file(), relative
for label in soup.select('label[for]'):
    assert label['for'] in ids
for link in soup.select('a[href^="#"]'):
    assert link['href'][1:] in ids, link['href']

raw_path = root / 'data/wolt-source.html'
if raw_path.exists():
    source = BeautifulSoup(raw_path.read_text(encoding='utf-8'), 'html.parser')
    state = json.loads(max(source.find_all('script', type='application/json'), key=lambda x:len(x.text)).text)
    assortment = next(q['state']['data'] for q in state['queries'] if q['queryKey'][:2] == ['venue-assortment','category-listing'])
    original = {p['id']:p for p in assortment['items']}
    assert set(original) == {p['id'] for p in products}, 'A source product is missing'
    for p in products:
        o = original[p['id']]
        assert p['price'] == o['price'] and p['originalPrice'] == o['original_price'], p['id']
        assert p['name'] == ' '.join(o['name'].split()), p['id']
        assert p['description'] == o.get('description','').strip(), p['id']
        assert p['available'] == (not bool(o['disabled_info'])), p['id']
        assert p['sourceImage'] == o['images'][0]['url'], p['id']
        expected = {c['id'] for c in assortment['categories'] if p['id'] in c['item_ids']}
        assert set(p['categories']) == expected, p['id']
print(f'PASS: {len(products)} unique products; all source prices, photos, availability and categories match; all local assets resolve.')
