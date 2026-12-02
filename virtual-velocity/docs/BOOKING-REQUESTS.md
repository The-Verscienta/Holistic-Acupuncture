# New-patient visit requests

New patients ask for a time on `/book` without making a Jane account. Staff book the visit in Jane and contact the patient. It's **off by default**: until it's turned on, `/book` links to Jane.

**A request doesn't reserve a time.** Two people can ask for the same one, and the list doesn't know what's booked in Jane.

## How it works

1. Staff publish times in Kiln's **Available times** list. `/book` gets them from `GET /api/booking-request` and groups them by day.
2. The patient sends a first choice, an optional backup, and their name, phone and email. If none of the times work, they can suggest a time of their own. There are no health questions.
3. `POST /api/booking-request` checks the request against the times published right then, and saves it in a separate, private Kiln form. Patients only see "We got your request" after Kiln confirms it was saved.
4. Staff get an email that says to check Kiln. **It never includes patient details.**

| If this happens | The patient sees |
|---|---|
| Kiln is down, its form is inactive or set up wrong, or email or the rate limit isn't configured | Please call |
| No times are left | Please call |
| A chosen time was unpublished | Choose another (their details are kept) |
| Kiln doesn't confirm it saved the request | Don't send it again; call to check. Staff are emailed too, because it may have been saved. |
| The staff email fails | "We got your request". The error is logged. The page says to call if they don't hear back by the end of the next business day. |

Requests are never retried automatically, because that could save them twice.

## Set up the Kiln form

The clinic's form, **New Patient Visit Request**, was set up on December 1, 2026. It's **inactive**. **Keep it inactive until launch** (see [Turn it on](#launch-checklist)).

If it ever has to be recreated, you'll need a Kiln **admin** account. **Kiln makes new forms active, and so public, right away:** before adding any fields, untick **Active** on the **General** tab and save. Use the slug **`new-patient-booking`** and exactly these fields:

| Machine name | Type | Required | Notes |
|---|---|---|---|
| `name` | Single line text | Yes | |
| `phone` | Phone | Yes | |
| `email` | Email | Yes | |
| `first_choice` | Single line text | Yes | The site checks it against the published times |
| `backup_choice` | Single line text | No | The site checks this too |
| `preferred_time` | Date and time | No | Optional field; see [A time of the patient's own](#a-time-of-the-patients-own) |

Online requests stop, and patients are asked to call, if a field is missing, extra or set up differently. The one exception is `preferred_time`, which can be left out. That's on purpose: Kiln drops fields it doesn't recognize, so a renamed `phone` would otherwise save requests without phone numbers.

Privacy settings:

- **Notification email:** leave blank. Kiln's version includes everything the patient entered.
- **Confirmation email (autoresponder):** off.
- **Human verification:** off. The site doesn't support it, so online requests would stop.
- **Webhooks** (`/editor/webhooks`): don't send `form.submitted` anywhere. It includes the patient's details, and Kiln keeps a copy in its delivery log for 30 days. **Kiln selects this event by default when you add a webhook, so untick it every time.** On December 1, 2026, neither of the two existing webhooks included it. Check again before launch.

While the form is active, Kiln's own page for it (`/forms/new-patient-booking`) and its API are public too. Requests sent there skip this site's checks, so they can ask for any time, and **don't email staff**, so don't share that link, and check Entries regularly.

## Update the times

Times are in Kiln's **Available times** list. **They're public once published, so never add patient names, notes or any other content.**

**To add a time:**

1. In Kiln's **Content**, create a new **Available time**. Leave the title blank and click **Save draft**. If you see "Untitled available_time," that's expected for now.
2. Under **Custom fields**, choose the **Date** and **Start time**. Use Milwaukee (Central) time. The site adjusts for daylight saving time.
3. Click **Save draft**. The title changes to the date and time, such as `2026-12-08 14:15`. Check that it's right.
4. Click **Publish now**, then check `/book`.

**To remove a time**, open it and click **Unpublish**. Do this **as soon as it's booked in Jane**, whoever booked it. To change a time, unpublish it and add a new one.

- Published and unpublished times can take about 30 seconds to update on `/book`. Pages that are already open don't update, but each request is checked against the times published when it's sent.
- The site hides past times, times less than 24 hours away (`MIN_NOTICE_HOURS` in `src/lib/booking.ts`), and repeats. To keep the list tidy, unpublish old times and move them to the trash.
- "None of these work. Please contact me." appears after the times. If there are no times to show, `/book` asks patients to call instead.
- **Publishing and unpublishing need an admin account by default.** Kiln can let editors do both, but that setting covers all the content they can edit, not just this list. Reading requests always needs an admin account.

### How the list is set up

It's a custom content type, created in `/editor/types` on December 1, 2026:

| Setting | Value |
|---|---|
| Machine name | `available_time` (`AVAILABLE_TIME_TYPE` in `src/lib/booking.ts`) |
| URL segment | `available-times` |
| Title template | `{{ field.visit_date }} {{ field.start_time }}` |
| Public index of published entries | Off |
| New entries: noindex and nofollow | On |
| Fields | `visit_date` (**Date**) and `start_time` (**Time of day**), both required |

The site needs these machine names and field types. If a field is renamed, its times are hidden.

**Don't switch to Kiln's "Date & time range" field.** If its time zone is left blank, it uses Kiln's default, which is UTC unless that's been changed. A 2:15 PM visit would then be saved as 2:15 PM UTC, which is 8:15 AM here in winter. It would also make each time an event, which Kiln can include in its public calendar feeds.

Kiln also gives each published time a simple public page. The site never uses it.

## A time of the patient's own

When a patient chooses "None of these work. Please contact me," `/book` can ask **"Is there a time that would work for you?"** It's optional. Staff get a time to offer instead of starting from scratch. **It isn't a booking, and the time may not be free**: Kiln only checks the limits below, not your calendar, days of the week or holidays.

The question only appears if the Kiln form has a `preferred_time` field. Without one, the form works as before.

**Add it only once Kiln runs v1.14.1 on every server.** Older versions don't have **Date and time** fields. During an update or after a rollback, Kiln leaves the field out and drops the answer, and then the site doesn't ask. Before rolling back to v1.13.x or earlier, delete the field: those versions fail to show a form that has one.

To add it, open the form in Kiln's builder:

1. Under **Add a field**, click **Date and time**.
2. In **Field settings**, set **Machine name** to `preferred_time`, and leave **Required** unticked. Don't give it a condition: the site decides when to show it.
3. **Label** and **Help text** appear on `/book` as you write them. For example: *Is there a time that would work for you?* and *We're open Monday to Thursday, 9 AM to 6 PM.* Say which days you're open, because Kiln can't refuse the others.
4. Under **Limits**, tick **No past dates**. Set **Earliest time** and **Latest time** to the first and last time a first visit can **start**: with a 75-minute visit and a 7 PM close, the latest is 5:45 PM. Set **Slot length (minutes)** to 15 or 30.
5. On the form's **General** tab, set **Time zone** to `America/Chicago` and save. **No past dates** uses it, and without it Kiln uses UTC.

The site applies the same limits, plus its own rule that the time must be at least 24 hours away (`MIN_NOTICE_HOURS`). The picker on `/book` follows the limits too, so most patients can only choose allowed times. If Kiln still refuses a time, the patient is asked to choose another, and their other answers stay filled in.

The time is saved exactly as picked, such as `2026-12-09T15:30`, which is 3:30 PM Central. It's only sent with "None of these work."

## Handle a request

1. Open the form's **Entries** tab in Kiln. **Check the Spam entries too:** Kiln can mark a real request as spam, and deletes spam after 30 days.
2. Check that the time is still free in Jane.
3. Book the visit in Jane. **Don't use Save & Send Welcome Email**, which invites the patient to create an account.
4. Unpublish the time in Kiln, if you haven't already.
5. Contact the patient to confirm, and tell them how to get the printable forms.
6. Mark the entry reviewed, then delete it on your deletion schedule. Kiln keeps entries that aren't spam until someone deletes them. Backups may keep copies longer.

## Printable forms

`public/forms/new-patient-forms.pdf` is the clinic's blank intake form (Patient Intake Form v2.1). It's 9 letter-size pages with the clinic's wording. Page numbers and, on pages 2–9, spaces for the patient's name and date of birth were added for printing. `PRINTABLE_FORMS_URL` in `src/lib/config.ts` links to it.

- The link appears after a request is sent. Staff can also send it when they confirm: `https://holisticacupuncture.net/forms/new-patient-forms.pdf`
- **Anyone can open the PDF, even while the request form is off.** Before replacing it, check that the new file is **blank**, including its document properties. Keep the same file name so the link still works.
- Before publishing a new version, check that each question is on the same page as its writing lines, especially medications and allergies.
- Patients bring the completed form with them, and **shouldn't email it**.

The PDF is only the intake form. The clinic has these on paper, and they aren't on the site:

- **Every new patient:** patient policies, treatment consent and the payment agreement.
- **Only for RRT or cupping:** a separate form with the extra safety questions for those treatments.

## Launch checklist

**Before turning it on**

- [ ] The compliance adviser has approved the process, the page wording, the printable forms, and the limits on portal access.
- [ ] Any agreements needed (such as HIPAA BAAs) are in place for everything that handles requests: Cloudflare, and the hosts of Kiln, its database and its backups. Ask the adviser about the email service too.
- [ ] Kiln admin access is limited to people who need it, with two-step sign-in. There's a schedule for deleting entries.
- [ ] Someone is responsible for answering requests and updating the times, with a backup person. The page suggests a reply by the end of the next business day; change that if it isn't realistic.
- [ ] **Cloudflare Zaraz doesn't run on `/book`, with or without the trailing slash.** Meta Pixel runs there, and this code can't turn it off. Check the live page's network requests. Also check that no Cloudflare setting logs request contents.
- [ ] The PDF opens on the live site, and a test print is easy to read and fill out.
- [ ] Staff know when new patients sign the paper policies, treatment consent and payment agreement, and when to use the RRT or cupping form.
- [ ] The compliance adviser has confirmed how the clinic handles its Notice of Privacy Practices, and that the intake form's privacy wording is accurate. `/privacy` says patients can ask for the full notice.
- [ ] Jane support has explained how to book without sending an account invitation, and what "Send manually" does to forms already sent.
- [ ] `/privacy`, `/terms` and the FAQ match the new process. `/terms` still says "our online booking system".
- [ ] The Available times list and the Kiln form are set up as above, including `preferred_time` if you want it. The form is still inactive, and no webhook includes `form.submitted`. `RESEND_API_KEY` and `PUBLIC_ADMIN_EMAIL` are set on the Worker, and staff check that inbox. `RESEND_FROM_EMAIL` uses a verified domain.

**Turn it on**

1. In Kiln, publish the real times (see [Update the times](#update-the-times)). They're public right away. Then tick **Active** on the form's **General** tab and save. This also makes Kiln's own form page public, so go straight to the next step.
2. In Cloudflare, go to the Worker's **Builds** settings and set the **build** variable `BOOKING_REQUESTS_ENABLED=true`. A runtime variable won't work. Then rebuild. Builds of other branches may use it too, and would save to the same Kiln form. If you do this before step 1, `/book` asks patients to call.
3. On the live site, send a request with made-up details. Check that it's in Kiln and that the email has no patient details. Then delete it.
4. Check for tracking: with the browser's network panel open, load `/book`, fill in the form and send it. Nothing should go to Google, Meta or `/cdn-cgi/zaraz`. Delete this request too.
5. Once the form works, update Jane:
   - Turn off public online booking.
   - Set both intake forms to **Send manually**. First make sure patients who already have a first visit booked can finish their forms.
   - Change the booking message, welcome heading and visit instructions, which still describe booking or filling out forms online.

**To turn it off:** turn Jane's online booking back on and set its forms back to automatic. Then remove the build variable and rebuild. Once `/book` shows the Jane button again, untick **Active** on the Kiln form and save, so its own page stops taking requests. Saved requests stay in Kiln, so finish answering them.

**To stop requests quickly**, untick **Active** on the Kiln form and save. Kiln stops accepting requests, and within about 30 seconds `/book` asks new visitors to call. Pages that are already open may still show the form, but anything sent from them is refused.

## Tracking changes

When this is on, `/book` doesn't load Google Analytics or send phone-click events, so its visits and calls won't appear in those reports. The Jane button is gone too, so the "Book CTA" click no longer fires.

## Spam protection

The endpoint only accepts JSON sent from this site. It limits request size, has a hidden field that catches bots, and allows about 5 tries per minute from each IP address. Cloudflare counts these separately in each location, so it isn't a strict global limit. Kiln also has its own limit. It may count all requests from this site together, so a burst could make some patients wait a minute. If spam becomes a problem, add Cloudflare Turnstile to both the page and the endpoint.

## Test

`npm run test:booking` tests the rules for times (including daylight saving time), the form setup and patient details (Node 22.18+). To try the page locally, set `BOOKING_REQUESTS_ENABLED=true` in `.env`, and set `RESEND_API_KEY` and `PUBLIC_ADMIN_EMAIL` in `.dev.vars`. **Point `KILN_API_URL` at a test Kiln, never the live one:** requests sent from your computer are really saved. Use made-up details.
