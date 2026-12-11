// Character counter for TextArea.astro. Reads the field id from the tag's
// data-id (define:vars would make the body, and so its CSP hash, vary).
(function () {
  var id = document.currentScript && document.currentScript.dataset.id;
  if (!id) return;
  var textarea = document.getElementById(id);
  var counter = document.getElementById(id + '-count');
  if (!(textarea instanceof HTMLTextAreaElement) || !counter) return;
  var updateCount = function () {
    counter.textContent = String(textarea.value.length);
  };
  textarea.addEventListener('input', updateCount);
  updateCount();
})();
