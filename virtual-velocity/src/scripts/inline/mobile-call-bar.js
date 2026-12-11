(function () {
  var bar = document.getElementById('mobile-call-bar');
  if (!bar) return;
  var shown = false;
  window.addEventListener('scroll', function () {
    if (window.scrollY > 300 && !shown) {
      shown = true;
      bar.classList.remove('translate-y-full');
      bar.removeAttribute('inert');
    }
  }, { passive: true });
})();
