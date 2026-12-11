document.querySelectorAll('a[href*="jane"]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    if (typeof window.gtag !== 'function') return;
    window.gtag('event', 'book_appointment_click', {
      event_category: 'conversion',
      event_label: 'Book Appointment Button'
    });
  });
});
