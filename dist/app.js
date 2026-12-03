(() => {
  'use strict';
  const catalog = window.BLOOM_CATALOG;
  const $ = id => document.getElementById(id);
  if (!catalog || !Array.isArray(catalog.products)) {
    $('product-grid').textContent = 'კატალოგი ვერ ჩაიტვირთა. გთხოვთ, განაახლოთ გვერდი ან გახსნათ ჩვენი Wolt-ის მაღაზია.';
    return;
  }
  const PAGE_SIZE = 12;
  const categoryById = new Map(catalog.categories.map(c => [c.id, c]));
  const productById = new Map(catalog.products.map(p => [p.id, p]));
  const favoriteKey = 'bloom-tbilisi-favorites-v1';
  const featuredIds = ['6bd7db1a938b94ee1eb4c837', '8f79180bdcf9ffd15cac473d', 'ea9d0d6d69f426b48bee2657', '048c7957642f966a64fef652'];
  const ranked = new Map(featuredIds.map((id, index) => [id, index]));
  const money = value => `${new Intl.NumberFormat('ka-GE', {maximumFractionDigits: 2}).format(value / 100)} ₾`;
  const heartIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg>';
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  let favorites = readFavorites();
  let shown = PAGE_SIZE;
  let currentProduct = null;
  let toastTimer;
  let searchTimer;
  let state = readUrl();

  function readFavorites() {
    try {
      const saved = JSON.parse(localStorage.getItem(favoriteKey) || '[]');
      return new Set(Array.isArray(saved) ? saved.filter(id => productById.has(id)) : []);
    } catch { return new Set(); }
  }
  function readUrl() {
    const params = new URLSearchParams(location.search);
    const category = params.get('category') || 'all';
    const budget = params.get('budget') || 'all';
    const sort = params.get('sort') || 'recommended';
    return {
      category: categoryById.has(category) || category === 'offers' ? category : 'all',
      q: (params.get('q') || '').slice(0, 200),
      budget: ['all', 'under50', '50to100', '100to200', 'over200'].includes(budget) ? budget : 'all',
      sort: ['recommended', 'price-asc', 'price-desc', 'name'].includes(sort) ? sort : 'recommended',
      saved: params.get('saved') === '1',
    };
  }
  function updateUrl() {
    const url = new URL(location.href);
    const params = new URLSearchParams();
    for (const key of ['category', 'q', 'budget', 'sort']) {
      if (state[key] && !['all', 'recommended'].includes(state[key])) params.set(key, state[key]);
    }
    if (state.saved) params.set('saved', '1');
    if (currentProduct) params.set('product', currentProduct.id);
    url.search = params.toString();
    try { history.replaceState(null, '', url); } catch { /* file:// previews may restrict history */ }
  }
  function baseMatch(product) {
    if (state.saved && !favorites.has(product.id)) return false;
    const price = product.price;
    if (state.budget === 'under50' && price >= 5000) return false;
    if (state.budget === '50to100' && (price < 5000 || price >= 10000)) return false;
    if (state.budget === '100to200' && (price < 10000 || price >= 20000)) return false;
    if (state.budget === 'over200' && price < 20000) return false;
    const words = state.q.toLocaleLowerCase('ka').trim().split(/\s+/).filter(Boolean);
    const searchable = [product.name, product.description, ...product.categories.map(id => categoryById.get(id).name)].join(' ').toLocaleLowerCase('ka');
    return words.every(word => searchable.includes(word));
  }
  function categoryMatch(product, category = state.category) {
    if (category === 'all') return true;
    if (category === 'offers') return product.originalPrice > product.price;
    return product.categories.includes(category);
  }
  function filteredProducts() {
    return catalog.products.filter(p => baseMatch(p) && categoryMatch(p)).sort((a, b) => {
      if (state.sort === 'price-asc') return a.price - b.price;
      if (state.sort === 'price-desc') return b.price - a.price;
      if (state.sort === 'name') return a.name.localeCompare(b.name, 'ka');
      return (ranked.get(a.id) ?? 100) - (ranked.get(b.id) ?? 100);
    });
  }
  function priceNode(product) {
    const node = el('div', 'price');
    node.append(el('span', '', money(product.price)));
    if (product.originalPrice > product.price) {
      const old = el('del', 'old-price', money(product.originalPrice));
      old.setAttribute('aria-label', `ძველი ფასი: ${money(product.originalPrice)}`);
      node.append(old);
    }
    return node;
  }
  function productCard(product) {
    const card = el('article', 'product-card');
    card.dataset.productId = product.id;
    const imageArea = el('div', 'product-image-area');
    const open = el('button', 'product-open');
    open.type = 'button';
    open.setAttribute('aria-label', `${product.name} — დეტალების ნახვა`);
    open.addEventListener('click', () => openProduct(product));
    const image = el('img');
    image.src = product.image;
    image.alt = product.name;
    image.loading = 'lazy';
    image.width = 640;
    image.height = 800;
    open.append(image);
    imageArea.append(open);
    const favorite = el('button', 'icon-button favorite-button');
    favorite.type = 'button';
    favorite.innerHTML = heartIcon;
    favorite.setAttribute('aria-pressed', String(favorites.has(product.id)));
    favorite.setAttribute('aria-label', `${product.name} — ${favorites.has(product.id) ? 'რჩეულებიდან ამოშლა' : 'რჩეულებში შენახვა'}`);
    favorite.addEventListener('click', () => toggleFavorite(product.id));
    imageArea.append(favorite);
    if (product.originalPrice > product.price) {
      imageArea.append(el('span', 'product-badge', `−${Math.round((1 - product.price / product.originalPrice) * 100)}%`));
    }
    const info = el('div', 'product-info');
    info.append(el('p', 'product-category', categoryById.get(product.categories[0]).name));
    const heading = el('h3', 'product-title');
    const title = el('button', '', product.name);
    title.type = 'button';
    title.addEventListener('click', () => openProduct(product));
    heading.append(title);
    info.append(heading);
    const bottom = el('div', 'product-bottom');
    const wolt = el('a', 'card-wolt');
    wolt.href = product.woltUrl;
    wolt.target = '_blank';
    wolt.rel = 'noopener noreferrer';
    wolt.setAttribute('aria-label', `${product.name} — ამ პროდუქტის Wolt-ზე გახსნა`);
    wolt.append(el('span', 'wolt-word', 'Wolt'), el('span', '', '-ზე ნახვა'));
    bottom.append(priceNode(product), wolt);
    info.append(bottom);
    card.append(imageArea, info);
    return card;
  }
  function renderCategories() {
    const base = catalog.products.filter(baseMatch);
    const categories = [{id: 'all', name: 'ყველა'}, ...catalog.categories, {id: 'offers', name: 'შეთავაზებები'}];
    const fragment = document.createDocumentFragment();
    for (const category of categories) {
      const count = base.filter(p => categoryMatch(p, category.id)).length;
      const button = el('button', 'category-button', category.name);
      button.type = 'button';
      button.dataset.category = category.id;
      button.setAttribute('aria-pressed', String(state.category === category.id));
      button.append(el('span', '', String(count)));
      button.addEventListener('click', () => {
        state.category = category.id;
        changed();
        $('categories').querySelector(`[data-category="${category.id}"]`)?.focus({preventScroll: true});
      });
      fragment.append(button);
    }
    $('categories').replaceChildren(fragment);
  }
  function renderChips() {
    const chips = [];
    if (state.category !== 'all') chips.push(['category', state.category === 'offers' ? 'შეთავაზებები' : categoryById.get(state.category).name]);
    if (state.q.trim()) chips.push(['q', `ძიება: ${state.q.trim()}`]);
    if (state.budget !== 'all') chips.push(['budget', $('budget').selectedOptions[0].textContent]);
    if (state.saved) chips.push(['saved', 'რჩეულები']);
    const fragment = document.createDocumentFragment();
    for (const [key, label] of chips) {
      const chip = el('button', 'filter-chip');
      chip.setAttribute('aria-label', `${label} — ფილტრის მოხსნა`);
      chip.append(el('span', '', label), el('span', '', '×'));
      chip.addEventListener('click', () => {
        state[key] = ['category', 'budget'].includes(key) ? 'all' : key === 'q' ? '' : false;
        changed();
      });
      fragment.append(chip);
    }
    $('active-filters').replaceChildren(fragment);
    $('reset-filters').hidden = chips.length === 0 && state.sort === 'recommended';
  }
  function render() {
    $('search').value = state.q;
    $('budget').value = state.budget;
    $('sort').value = state.sort;
    $('saved-button').setAttribute('aria-pressed', String(state.saved));
    $('saved-count').textContent = favorites.size;
    $('saved-count').hidden = !favorites.size;
    renderCategories();
    renderChips();
    const products = filteredProducts();
    const fragment = document.createDocumentFragment();
    products.slice(0, shown).forEach(product => fragment.append(productCard(product)));
    $('product-grid').replaceChildren(fragment);
    $('result-count').textContent = `${state.saved ? 'რჩეულებშია' : 'ნაპოვნია'} ${products.length} პროდუქტი`;
    $('empty-state').hidden = products.length !== 0;
    $('load-more').hidden = products.length <= shown;
    $('load-more').textContent = `მეტის ნახვა (${Math.min(PAGE_SIZE, Math.max(0, products.length - shown))})`;
    $('shown-count').textContent = products.length ? `ნაჩვენებია ${Math.min(shown, products.length)} / ${products.length}` : '';
  }
  function changed() {
    shown = PAGE_SIZE;
    updateUrl();
    render();
  }
  function reset() {
    clearTimeout(searchTimer);
    state = {category: 'all', q: '', budget: 'all', sort: 'recommended', saved: false};
    changed();
  }
  function toggleFavorite(id) {
    if (favorites.has(id)) favorites.delete(id); else favorites.add(id);
    try { localStorage.setItem(favoriteKey, JSON.stringify([...favorites])); } catch { /* session favorites still work */ }
    toast(favorites.has(id) ? 'შენახულია რჩეულებში' : 'პროდუქტი ამოშლილია რჩეულებიდან');
    render();
    if (currentProduct) updateDialogFavorite();
  }
  function toast(message) {
    clearTimeout(toastTimer);
    $('toast').textContent = message;
    $('toast').classList.add('visible');
    toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 2300);
  }
  function updateDialogFavorite() {
    const selected = favorites.has(currentProduct.id);
    $('dialog-favorite').textContent = selected ? 'რჩეულებიდან ამოშლა' : 'რჩეულებში შენახვა';
    $('dialog-favorite').setAttribute('aria-pressed', String(selected));
  }
  function openProduct(product) {
    currentProduct = product;
    $('dialog-image').src = product.image;
    $('dialog-image').alt = product.name;
    $('dialog-title').textContent = product.name;
    $('dialog-category').textContent = product.categories.map(id => categoryById.get(id).name).join(' · ');
    $('dialog-price').replaceChildren(priceNode(product));
    $('dialog-description').textContent = product.description || 'დამატებითი ინფორმაცია იხილე Wolt-ზე ან დაგვიკავშირდი ტელეფონით.';
    const note = product.categories.map(id => categoryById.get(id).description).find(description => description.includes('ჩანაცვლდეს'));
    $('dialog-category-note').textContent = note || '';
    $('dialog-category-note').hidden = !note;
    $('dialog-wolt').href = product.woltUrl;
    $('dialog-wolt').innerHTML = 'შეუკვეთე <b class="wolt-word">Wolt</b>-ზე';
    updateDialogFavorite();
    if (!$('product-dialog').open) $('product-dialog').showModal();
    document.body.classList.add('dialog-open');
    updateUrl();
  }
  function closeProduct() { $('product-dialog').close(); }
  $('dialog-close').addEventListener('click', closeProduct);
  $('product-dialog').addEventListener('click', event => {
    if (event.target === $('product-dialog')) {
      const rect = $('product-dialog').getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeProduct();
    }
  });
  $('product-dialog').addEventListener('close', () => {
    currentProduct = null;
    document.body.classList.remove('dialog-open');
    updateUrl();
  });
  $('dialog-favorite').addEventListener('click', () => { if (currentProduct) toggleFavorite(currentProduct.id); });
  $('filter-form').addEventListener('submit', event => event.preventDefault());
  $('search').addEventListener('input', event => {
    clearTimeout(searchTimer);
    const value = event.target.value.slice(0, 200);
    searchTimer = setTimeout(() => { state.q = value; changed(); }, 130);
  });
  $('budget').addEventListener('change', event => { state.budget = event.target.value; changed(); });
  $('sort').addEventListener('change', event => { state.sort = event.target.value; changed(); });
  $('reset-filters').addEventListener('click', reset);
  $('empty-reset').addEventListener('click', reset);
  $('load-more').addEventListener('click', () => { shown += PAGE_SIZE; render(); });
  $('saved-button').addEventListener('click', () => {
    state.saved = !state.saved;
    state.category = 'all'; state.q = ''; state.budget = 'all';
    changed();
    $('catalog').scrollIntoView({behavior: 'smooth'});
  });
  $('romance-button').addEventListener('click', () => {
    reset();
    const romance = catalog.categories.find(c => c.slug === 'love-and-romance-5');
    if (romance) state.category = romance.id;
    changed();
    $('catalog').scrollIntoView({behavior: 'smooth'});
  });
  $('menu-toggle').addEventListener('click', () => {
    const expanded = $('menu-toggle').getAttribute('aria-expanded') === 'true';
    $('mobile-nav').hidden = expanded;
    $('menu-toggle').setAttribute('aria-expanded', String(!expanded));
    $('menu-toggle').setAttribute('aria-label', expanded ? 'მენიუს გახსნა' : 'მენიუს დახურვა');
  });
  $('mobile-nav').querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
    $('mobile-nav').hidden = true;
    $('menu-toggle').setAttribute('aria-expanded', 'false');
    $('menu-toggle').setAttribute('aria-label', 'მენიუს გახსნა');
  }));
  window.addEventListener('storage', event => { if (event.key === favoriteKey) { favorites = readFavorites(); render(); if (currentProduct) updateDialogFavorite(); } });
  window.addEventListener('popstate', () => { state = readUrl(); shown = PAGE_SIZE; render(); });
  const dateParts = new Intl.DateTimeFormat('en-GB', {day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Tbilisi'}).formatToParts(new Date(catalog.source.capturedAt));
  $('updated-date').textContent = ['day', 'month', 'year'].map(type => dateParts.find(part => part.type === type).value).join('.');
  render();
  const initialProduct = new URLSearchParams(location.search).get('product');
  if (productById.has(initialProduct)) openProduct(productById.get(initialProduct));
})();
