"""Import the public Bloom Tbilisi Wolt page; no account or private API required.

Run: python -X utf8 scripts/import-wolt.py [--refresh]
Prices are integer tetri throughout. Images are downloaded into this project.
"""
import concurrent.futures
import datetime as dt
import io
import json
import pathlib
import re
import sys
import urllib.request
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup
from PIL import Image, ImageOps

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = "https://wolt.com/ka/geo/tbilisi/venue/bloom-tbilisi1"
HEADERS = {"User-Agent": "Mozilla/5.0", "Accept-Language": "ka,en;q=0.8"}


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=60) as response:
        return response.read()


def main():
    raw = ROOT / "data/wolt-source.html"
    raw.parent.mkdir(exist_ok=True)
    if "--refresh" in sys.argv or not raw.exists():
        raw.write_bytes(fetch(SOURCE))
    soup = BeautifulSoup(raw.read_text(encoding="utf-8"), "html.parser")
    scripts = soup.find_all("script", type="application/json")
    state = json.loads(max(scripts, key=lambda item: len(item.text)).text)
    assortment = next(q["state"]["data"] for q in state["queries"]
                      if q["queryKey"][:2] == ["venue-assortment", "category-listing"])
    venue = next(q["state"]["data"]["venue"] for q in state["queries"]
                 if q["queryKey"][:2] == ["venue", "static"])
    links = {}
    category_cache = ROOT / "data/categories"
    category_cache.mkdir(exist_ok=True)
    pages = [soup]
    for category in assortment["categories"]:
        cached = category_cache / f"{category['id']}.html"
        if "--refresh" in sys.argv or not cached.exists():
            cached.write_bytes(fetch(SOURCE + "/items/" + category["slug"]))
        pages.append(BeautifulSoup(cached.read_text(encoding="utf-8"), "html.parser"))
    for page in pages:
        for anchor in page.find_all("a", href=True):
            match = re.search(r"-itemid-([a-f0-9]{24})$", urlparse(anchor["href"]).path)
            url = urljoin(SOURCE, anchor["href"])
            if match and url.startswith(SOURCE + "/"):
                links[match.group(1)] = url
    membership = {}
    categories = []
    for category in assortment["categories"]:
        categories.append({"id": category["id"], "name": category["name"].strip(),
                           "description": category.get("description", "").strip(),
                           "slug": category["slug"]})
        for item_id in category["item_ids"]:
            membership.setdefault(item_id, []).append(category["id"])
    products = []
    images = {}
    ordered_ids = list(membership)
    for item in sorted(assortment["items"], key=lambda x: ordered_ids.index(x["id"])):
        assert item["id"] in membership, f"Uncategorized item: {item['id']}"
        assert isinstance(item["price"], int) and item["price"] > 0
        assert item["images"], f"Missing photo: {item['id']}"
        assert item["id"] in links, f"Missing direct Wolt link: {item['id']}"
        image_url = item["images"][0]["url"]
        image_path = f"assets/{item['id']}.webp"
        images[image_path] = image_url
        products.append({
            "id": item["id"], "name": " ".join(item["name"].split()),
            "description": item.get("description", "").strip(),
            "price": item["price"], "originalPrice": item.get("original_price"),
            "available": not bool(item.get("disabled_info")),
            "categories": membership[item["id"]], "image": image_path,
            "sourceImage": image_url, "woltUrl": links[item["id"]],
        })
    assert len(products) == len(set(p["id"] for p in products))
    assert set(membership) == set(p["id"] for p in products)
    images["assets/store.webp"] = venue["image_url"]

    def download(entry):
        relative, url = entry
        target = ROOT / "dist" / relative
        if target.exists():
            return
        target.parent.mkdir(exist_ok=True, parents=True)
        image = ImageOps.exif_transpose(Image.open(io.BytesIO(fetch(url)))).convert("RGB")
        image.thumbnail((1400, 1600))
        image.save(target, "WEBP", quality=88, method=5)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        list(executor.map(download, images.items()))
    captured = dt.datetime.fromtimestamp(raw.stat().st_mtime, dt.timezone.utc).isoformat()
    result = {
        "store": {"name": venue["name"], "phone": venue["phone"],
                  "address": "გიორგი ჭყონდიდელის ქუჩა 26, თბილისი", "woltUrl": SOURCE,
                  "mapsUrl": "https://www.google.com/maps?cid=6158976906873746648"},
        "source": {"url": SOURCE, "capturedAt": captured, "currency": "GEL", "priceUnit": "tetri"},
        "categories": categories, "products": products,
    }
    serialized = json.dumps(result, ensure_ascii=False, indent=2)
    (ROOT / "dist/catalog.json").write_text(serialized, encoding="utf-8")
    (ROOT / "dist/catalog-data.js").write_text("window.BLOOM_CATALOG = " + serialized + ";\n", encoding="utf-8")
    report = {"products": len(products), "available": sum(p["available"] for p in products),
              "categories": len(categories), "images": len(images), "source": SOURCE, "capturedAt": captured}
    (ROOT / "data/import-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
