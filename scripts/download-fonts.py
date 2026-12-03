"""Vendor the open-source Noto Georgian fonts used by the static website."""
import pathlib
import re
import urllib.request

root = pathlib.Path(__file__).resolve().parents[1] / 'dist/assets'
url = 'https://fonts.googleapis.com/css2?family=Noto+Sans+Georgian:wght@400;500;600;700&family=Noto+Serif+Georgian:wght@400&display=swap'
css = urllib.request.urlopen(url, timeout=30).read().decode()
rules = []
for block in re.findall(r'@font-face\s*\{[^}]+\}', css):
    family = re.search(r"font-family: '([^']+)'", block).group(1)
    weight = re.search(r'font-weight: (\d+)', block).group(1)
    remote = re.search(r'url\(([^)]+)\)', block).group(1)
    name = f"georgian-{'sans' if 'Sans' in family else 'serif'}-{weight}.ttf"
    (root / name).write_bytes(urllib.request.urlopen(remote, timeout=30).read())
    block = block.replace(family, 'Bloom Sans' if 'Sans' in family else 'Bloom Serif').replace(remote, name)
    rules.append(block)
(root / 'fonts.css').write_text('\n'.join(rules), encoding='utf-8')
for family in ['notosansgeorgian', 'notoserifgeorgian']:
    license_url = f'https://raw.githubusercontent.com/google/fonts/main/ofl/{family}/OFL.txt'
    (root / f'{family}-OFL.txt').write_bytes(urllib.request.urlopen(license_url, timeout=30).read())
print(f'Vendored {len(rules)} fonts and their licenses.')
