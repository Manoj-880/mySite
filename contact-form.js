/* ================================================================
   CONTACT FORM — posts to a Google Apps Script web app that appends
   a row to Google Sheets and emails a notification.
   Setup: scripts/contact-form-apps-script.gs, then paste the /exec URL
   below. While FORM_ENDPOINT is empty the form falls back to opening
   the visitor's email app with the message pre-filled.
================================================================ */
(function () {
    const FORM_ENDPOINT = 'https://script.google.com/macros/s/AKfycbw1hWibzTBbECm2m8cNGaBdJOcS89O5YAkxbpI0sB7cBZkRKRP1xHFA_cTj6K2CDZBU/exec';
    // Cloudflare Turnstile *site* key (public). Leave empty to disable the challenge.
    const TURNSTILE_SITE_KEY = '';
    const FALLBACK_EMAIL = 'manoj.inamanamelluri123@gmail.com';
    const MIN_FILL_MS = 2500; // humans take longer than this to fill a form

    const form = document.getElementById('contact-form');
    if (!form) return;

    const status = document.getElementById('cf-status');
    const submit = form.querySelector('button[type="submit"]');
    const label = submit.querySelector('.cf-btn-label');
    const loadedAt = Date.now();

    let widgetId = null;
    let token = '';
    let waiting = null;

    // Load Turnstile lazily, the first time someone touches the form.
    const loadTurnstile = () => {
        if (!TURNSTILE_SITE_KEY || widgetId !== null || window._tsLoading) return;
        window._tsLoading = true;
        window._tsReady = () => {
            widgetId = turnstile.render('#cf-turnstile', {
                sitekey: TURNSTILE_SITE_KEY,
                appearance: 'interaction-only', // invisible unless Cloudflare needs a click
                theme: 'dark',
                callback: t => { token = t; if (waiting) { waiting(t); waiting = null; } },
                'expired-callback': () => { token = ''; },
                'error-callback': () => { token = ''; }
            });
        };
        const sc = document.createElement('script');
        sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=_tsReady';
        sc.async = true;
        document.head.appendChild(sc);
    };
    form.addEventListener('focusin', loadTurnstile, { once: true });

    const getToken = () => new Promise((resolve, reject) => {
        if (token) return resolve(token);
        loadTurnstile();
        waiting = resolve;
        setTimeout(() => { if (waiting === resolve) { waiting = null; reject(new Error('verification timeout')); } }, 10000);
    });

    const setStatus = (msg, type) => {
        status.textContent = msg;
        status.className = 'cf-status' + (type ? ' ' + type : '');
    };

    const readData = () => {
        const f = new FormData(form);
        const data = {};
        f.forEach((v, k) => { data[k] = String(v).trim(); });
        data.page = location.href;
        delete data['cf-turnstile-response'];
        return data;
    };

    const mailtoFallback = d => {
        const body = [
            `Name: ${d.name}`, `Service: ${d.service || '-'}`, `Budget: ${d.budget || '-'}`,
            `Timeline: ${d.timeline || '-'}`, '', d.message
        ].join('\n');
        location.href = `mailto:${FALLBACK_EMAIL}?subject=${encodeURIComponent('Project enquiry from ' + d.name)}&body=${encodeURIComponent(body)}`;
    };

    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (!form.checkValidity()) { form.reportValidity(); return; }

        const data = readData();
        if (data.website) return; // honeypot filled: silently drop
        if (Date.now() - loadedAt < MIN_FILL_MS) {
            setStatus('Please take a moment to review your message, then send again.', 'error');
            return;
        }

        if (!FORM_ENDPOINT) { mailtoFallback(data); return; }

        submit.disabled = true;
        label.textContent = 'Sending…';
        setStatus('', '');
        try {
            if (TURNSTILE_SITE_KEY) data.token = await getToken();
            const res = await fetch(FORM_ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // avoids a CORS preflight
                body: JSON.stringify(data)
            });
            const out = await res.json();
            if (!out.ok) throw new Error(out.error || 'failed');
            form.reset();
            token = '';
            if (widgetId !== null) turnstile.reset(widgetId); // tokens are single-use
            setStatus("Thanks — your message is in. I'll reply within 1–2 business days.", 'success');
            if (typeof gtag === 'function') gtag('event', 'generate_lead', { method: 'contact_form' });
        } catch (err) {
            token = '';
            if (widgetId !== null) turnstile.reset(widgetId);
            setStatus(`Couldn't send that. Please email me directly at ${FALLBACK_EMAIL}.`, 'error');
        } finally {
            submit.disabled = false;
            label.textContent = 'Send message';
        }
    });
})();
