(function() {
  // The GA ID comes from the tag's data-ga-id: define:vars would make the
  // script body (and so its CSP hash) depend on a value.
  var gaId = document.currentScript && document.currentScript.dataset.gaId;
  if (!gaId) return;
  var CONSENT_KEY = 'analytics_consent';

  function getConsent() {
    var match = document.cookie.match(new RegExp('(^| )' + CONSENT_KEY + '=([^;]+)'));
    return match ? match[2] : null;
  }

  function setConsent(value) {
    var d = new Date();
    d.setTime(d.getTime() + 365 * 24 * 60 * 60 * 1000);
    document.cookie = CONSENT_KEY + '=' + value + ';expires=' + d.toUTCString() + ';path=/;SameSite=Lax;Secure';
  }

  function loadGA() {
    if (document.getElementById('ga-script')) return;
    var s = document.createElement('script');
    s.id = 'ga-script';
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + gaId;
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    window.gtag = gtag;
    gtag('js', new Date());
    gtag('config', gaId, {
      anonymize_ip: true,
      cookie_flags: 'SameSite=None;Secure'
    });
  }

  var consent = getConsent();
  if (consent === 'accepted') {
    loadGA();
  } else if (consent !== 'declined') {
    // Show banner for new visitors
    var banner = document.getElementById('cookie-consent');
    if (banner) banner.classList.remove('hidden');
  }

  document.addEventListener('click', function(e) {
    if (e.target && e.target.id === 'cookie-accept') {
      setConsent('accepted');
      loadGA();
      var banner = document.getElementById('cookie-consent');
      if (banner) banner.classList.add('hidden');
    } else if (e.target && e.target.id === 'cookie-decline') {
      setConsent('declined');
      var banner = document.getElementById('cookie-consent');
      if (banner) banner.classList.add('hidden');
    }
  });
})();
