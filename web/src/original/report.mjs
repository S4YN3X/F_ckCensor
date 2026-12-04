// Extracted from S4YN3X/F_ckCensor assets/inject.js (MIT, see LICENSE).
    const REPORT_URL = 'https://pzomqvgckpgkshxhpite.supabase.co/rest/v1/reported_tracks';
    const REPORT_KEY = 'nkrikZXlKaGJHY2lPaUpJVXpJMU5pSXNJblI1Y0NJNklrcFhWQ0o5LmV5SnBjM01pT2lKemRYQmhZbUZ6WlNJc0luSmxaaUk2SW5CNmIyMXhkbWRqYTNCbmEzTm9lR2h3YVhSbElpd2ljbTlzWlNJNkltRnViMjRpTENKcFlYUWlPakUzTnpVd05UZ3pOREVzSW1WNGNDSTZNakE1TURZek5ETTBNWDAuZ2dDeE0tdmVyM2dEV1VCV3loU0JmeTNuN3JwZFc4anRseFJRVkNYa2hOZ3x5b3VyIG1vbSBpcyBmYXR0o6O55';
    const OWN_REPORT_URL = 'https://mrqlfhiqjinueibsxnof.supabase.co';
    const OWN_REPORT_KEY = 'sb_publishable_6yhyZv93vTD26vz-F4VQSQ_pN12qEMn'; // публичный: только добавление записей
    async function postReport(url, key, body) {
        const r = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key },
            body: JSON.stringify(body),
        });
        // 409 — с этой установки о треке уже сообщали
        return r.ok || r.status === 409;
    }

    function reportKey() {
        return atob(REPORT_KEY.slice(5, REPORT_KEY.length - 5)).split('|')[0];
    }

export { REPORT_URL, OWN_REPORT_URL, OWN_REPORT_KEY, postReport, reportKey };
