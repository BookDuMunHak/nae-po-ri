const form = document.querySelector('#filters');
const query = document.querySelector('#query');
const year = document.querySelector('#year');
const groups = [...document.querySelectorAll('[data-year-group]')].map(group => ({
  group,
  entries: [...group.querySelectorAll('[data-entry]')].map(element => ({
    element,
    year: element.dataset.year,
    text: element.querySelector('div').textContent.normalize('NFKC').toLowerCase()
  }))
}));
const params = new URLSearchParams(location.search);
query.value = params.get('q') || '';
year.value = params.get('year') || '';
if (year.selectedIndex < 0) year.value = '';
form.hidden = false;

function filter() {
  const words = query.value.trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  let count = 0;
  for (const { group, entries } of groups) {
    let matches = 0;
    for (const entry of entries) {
      const visible = (!year.value || entry.year === year.value) && words.every(word => entry.text.includes(word));
      entry.element.hidden = !visible;
      if (visible) matches++;
    }
    group.hidden = matches === 0;
    count += matches;
  }
  document.querySelector('#no-results').hidden = count !== 0;
}

function updateUrl() {
  if (location.protocol === 'file:') return;
  const next = new URL(location.href);
  for (const field of [query, year]) {
    if (field.value.trim()) next.searchParams.set(field.name, field.value.trim());
    else next.searchParams.delete(field.name);
  }
  history.replaceState(null, '', next);
}

form.addEventListener('input', () => { filter(); updateUrl(); });
form.addEventListener('submit', event => {
  event.preventDefault();
  filter();
  updateUrl();
});
form.addEventListener('reset', () => requestAnimationFrame(() => { filter(); updateUrl(); }));
filter();
