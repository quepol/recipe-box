// Light, Dark or Match iPhone (Settings; this phone only). A plain script in the page head, so the right colours
// are there from the first paint. Light until someone chooses otherwise.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    let choice = 'light';
    try { choice = JSON.parse(localStorage.getItem('rb:theme')) || 'light'; } catch {}
    const dark = choice === 'dark' || (choice === 'auto' && system.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#17110d' : '#fbf7f0');
  };
  apply();
  system.addEventListener('change', apply);
  addEventListener('rb:theme', apply); // the setting was just changed
  addEventListener('pageshow', apply); // back from another page that changed it
})();
