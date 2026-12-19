# Play Console listing

Everything the Play Console asks for, written down so it is reviewed here rather than typed
from memory into a form. Nothing secret belongs in this file.

## Identity

| Field | Value |
| --- | --- |
| Package name | `com.hikashop.app` (set once at creation, never changeable) |
| App name | HikaShop |
| Default language | English (United Kingdom) |
| Type | App, free |
| Category | Business |
| Tags | Business tools, Productivity |
| Contact email | the address of the Hikari Software Play account |
| Website | https://www.hikashop.com |
| Privacy policy | https://hikashop-nicolas.github.io/hikashop-mobile/privacy.html |

Signing: upload key is `~/.keys/hikashop-release.keystore`, alias `hikashop`, SHA-256
`4611eb4a7ac0a780c50abdbfbd2310e36e8379022683175b5e1333c327914df7`. Turn Play App Signing on, so
Google holds the app signing key and this one stays the upload key, which support can reset.

## Short description (80 characters max)

> Follow your sales and run your HikaShop shop from your phone, tablet or browser.

## Full description (4000 characters max)

> Run your HikaShop shop from a phone, a tablet or a browser. Follow your sales, deal with your
> orders and keep your catalogue up to date without opening the Joomla or WordPress backend.
>
> The app talks to your own shop directly. There is no account to create and no service of ours in
> the middle: what you manage stays on your server and on your device. Card payments at the till go
> through Stripe, your shop's payment processor.
>
> WHAT IT DOES
>
> • Orders: read, search and filter them, change the status, edit the addresses, the products and
> the shipping and payment fees, or write an order by hand for a customer on the phone.
> • Products: full editing, with images, prices, variants, characteristics, related products, files
> and your own custom fields. Crop, zoom and rotate an image before attaching it.
> • Categories, customers, discounts and coupons.
> • Translations of what you sell, on a multilingual shop, without leaving the app.
> • A dashboard of revenue, orders, average basket and customers, by day, week, month or year, with
> your best sellers.
> • Barcodes, read with the camera or with a barcode reader.
> • Your own mass actions, exactly as they are configured in your backend.
> • Several shops, switched from the menu, each keeping its own key, its own currency and its own
> filters.
>
> IN YOUR OWN LANGUAGE
>
> The app is offered in every language HikaShop is translated into, fifty-eight of them counting the
> regional variants, and it starts in the one your device is set to. What your shop calls things,
> your order statuses and the labels of your custom fields, is read from your shop, so it reads as
> it does in your backend.
>
> WHAT YOU NEED
>
> • HikaShop Business 6.6.0 or newer, on Joomla or on WordPress. The app talks to a plugin that
> ships inside the Business package, so Essential and Starter shops do not answer it.
> • HTTPS on your shop.
>
> CONNECTING IT
>
> In your shop's backend, open System > App Devices and add a device. A QR code appears, it lasts a
> few minutes and works once. Scan it with the app. Your password is never typed into the app: the
> app is given a key of its own, listed in the backend with the date it was last used, and revocable
> on its own the day a phone is lost or somebody leaves.
>
> YOUR DATA
>
> The app keeps your shop's address and one key per shop, on the device, in the phone's secure
> storage. What you manage is sent to your own shop and nowhere else. When the till takes a card
> payment, Stripe's payment software in the app sends Stripe the card, the device's location and
> technical details of the device, as Stripe requires to take the payment. No analytics, no
> advertising, no account.
>
> The app is free and open source, GPL-3.0-or-later, the same licence as HikaShop and as Joomla:
> github.com/hikashop-nicolas/hikashop-mobile

## Graphics

| Asset | File | Size |
| --- | --- | --- |
| App icon | `docs/play/store-icon-512.png` | 512 x 512 |
| Feature graphic | `docs/play/feature-graphic.png` | 1024 x 500 |
| Phone screenshots | `docs/screenshots/04-phone-products.png`, `05-phone-order.png`, `06-phone-stores.png` | 780 x 1440 |
| Tablet screenshots | `docs/screenshots/01-dashboard.png`, `02-orders.png`, `03-product.png` | 2560 x 1440 |

Regenerate the two Play images with:

```sh
rsvg-convert -w 1024 -h 500 tools/play/feature-graphic.svg -o docs/play/feature-graphic.png
rsvg-convert -w 512 -h 512 public/icon.svg -o docs/play/store-icon-512.png
```

## App access

The app is a client for a shop, so a reviewer cannot see anything past the first screen
without one. Declare **All or some functionality is restricted**, and give the demo shop
below. Its account details are on the demo server, in `~/appdemo-review-credentials.txt`,
and belong in the Play form only, never in this repository.

Instruction name: **Pair the app with the demo shop**

> The app manages an existing HikaShop shop, which is a Joomla or WordPress e-commerce site.
> It shows nothing until it is paired with one, so please use the demo shop below.
>
> 1. Open https://appdemo.hikashop.com/administrator and sign in with the account provided.
> 2. Go to Components > HikaShop > System > App Devices, and press New.
> 3. A QR code and a short code appear. In the app, press Add a shop, then Scan the code with
>    the camera, or press Type a code and enter the short code by hand.
> 4. The code lasts five minutes and works once. If it expires, press New again for another.
>
> Once paired, the app shows that shop's dashboard, its orders, its products, its categories
> and its customers.

The shop runs HikaShop Business 6.6.0 on Joomla 6.1, with 141 products and a handful of
orders so the dashboard and the order list have something in them. It must stay up for as
long as the app is listed, since reviewers pair with it again at every update.

## Data safety

The Stripe Terminal SDK in the till (Tap to Pay and card readers) sends data to Stripe from the
device, and Play counts data an SDK sends off the device as collected by the app. Data sent to the
merchant's own shop is declared as collected too (not shared), for app functionality: Play counts
data sent off the device as collected even when it goes to a server the user chose, and this way
the form matches the privacy policy.

- Does the app collect or share any of the required data types? **Yes.**
- Is all data encrypted in transit? **Yes**: HTTPS to the shop, TLS from the Stripe SDK. The release
  build has no network security config, so Android refuses cleartext http://.
- Do you provide a way to delete data? **Yes**: uninstalling removes everything on the device; the
  merchant deletes shop data in the shop's backend and revokes the device under System > App
  Devices; Stripe data is managed through Stripe, as the merchant's processor.

Every type below: collected **yes**, shared **no** (Stripe is a service provider processing payments
for the merchant, and transfers to the merchant's shop happen on the user's action), not ephemeral.

| Category > type | Required or optional | Purposes | Why |
| --- | --- | --- | --- |
| Location > Approximate location | Optional (card payments only) | App functionality; Fraud prevention, security, and compliance | Stripe Terminal requires the device location to take a card payment. Sent to Stripe only. |
| Location > Precise location | Optional | App functionality; Fraud prevention, security, and compliance | Stripe's SDK declares and asks for ACCESS_FINE_LOCATION. |
| Financial info > User payment info | Optional | App functionality; Fraud prevention, security, and compliance | The card is read by the Stripe SDK and sent to Stripe. The app only sees brand, last 4 digits, authorisation code and payment reference, printed on the receipt and sent to the shop. |
| Financial info > Purchase history | Required (for the till) | App functionality | Till tickets and orders, sent to and read from the merchant's shop. |
| Personal info > Name | Optional | App functionality; Account management | Customer names on orders and customer screens, the operator's name at the till. |
| Personal info > Email address | Optional | App functionality | Customer e-mail (orders, customers, e-mailed receipts). |
| Personal info > Address | Optional | App functionality | Billing and shipping addresses edited in the app. |
| Personal info > Phone number | Optional | App functionality | Phone in customer addresses. |
| Photos and videos > Photos | Optional | App functionality | Product and category pictures uploaded to the shop. Barcode scanning sends no image. |
| Files and docs | Optional | App functionality | Files attached to products or custom fields. |
| App info and performance > Crash logs, Diagnostics | Optional | Fraud prevention, security, and compliance; Analytics | The Stripe SDK reports its own logs and reader diagnostics to Stripe. The app adds no crash reporting. |
| Device or other IDs | Optional | Fraud prevention, security, and compliance | The Stripe SDK (Tap to Pay attestation, READ_PHONE_STATE) identifies the device to Stripe. |

Not collected: contacts, messages, calendar, health and fitness, audio, web browsing, app activity
(no analytics, no ads), installed apps, search history, user IDs (the app has no account of its own;
pairing gives a per-shop key). Independent security review: no. Families policy: not applicable.

Permissions in the release APK that Stripe's SDK adds: location (coarse and fine, while in use,
never background), NFC, Bluetooth (scan without location, connect), Wi-Fi state, audio settings,
phone state and hiding overlays. Of Play's sensitive-permission forms, only the foreground service
one applies (the store monitor, below): no background location, SMS, call log, all files access,
exact alarm or full-screen intent. The app asks for POST_NOTIFICATIONS for its new order, low stock
and add-on alerts, and for the store monitor's notification.

## Foreground service declaration

The store monitor (`MonitorService`, `android/app/src/main/java/com/hikashop/app/`) is a
foreground service of type `specialUse`, so the release needs Play's declaration: Policy and
programs > App content > Foreground service permissions. Without it, an upload that adds
FOREGROUND_SERVICE_SPECIAL_USE is refused.

Type: **Special use**. Use case, if the list offers none that fits: entered manually, as below.

**Description of the app functionality that uses this foreground service type**

> HikaShop is the back office of the merchant's own HikaShop online shop. The optional "Store
> monitor" lets merchants who serve orders as they come in (a shop counter, a kitchen, a
> warehouse) learn of a new order about a minute after it is placed. It is off by default and
> the merchant switches it on themselves in the Stores tab, under Notifications > Store monitor. While it
> runs, a permanent notification says so, shows how many shops are watched and the time of the
> last check, and has a Stop button; the same switch in the app turns it off. About every
> minute the service asks each of the merchant's paired shops, over HTTPS, for new orders, low
> stock and alerts from the shop's add-ons, and shows a notification for each. Nothing else
> runs in it. Without the monitor, the app checks through WorkManager about every 15 minutes,
> which is the default.

**User impact if the task is deferred or interrupted**

> The merchant learns of an order late, which is what the monitor exists to prevent. A merchant
> who switches it on has orders to prepare, pack or hand over as soon as they come in (for
> example a click and collect order the customer comes to fetch, or a food order). WorkManager's
> 15 minute minimum, deferred further in Doze, means the customer may arrive before the merchant
> knows of the order. HikaShop shops are self-hosted Joomla and WordPress sites that do not
> send Firebase Cloud Messaging, so the app cannot be woken by a push message: checking the shop
> is the only way to know of an order, and only a foreground service, chosen by the user and
> visible all the time, can check it this often. No other foreground service type describes this
> task: it is not a data sync (nothing is uploaded or synchronised, only new orders are read)
> nor any other listed type.

**Video**: [`docs/play/store-monitor.mp4`](play/store-monitor.mp4) (71 s, 540x1200), on YouTube
as unlisted on the HikaShop channel: https://youtu.be/xhpWMeYBRdE (the link for the form). It shows the switch in the Stores tab >
Notifications, the monitor's notification, the app closed (the Calculator in front), then two
minutes later, once Android has paused the app, an order placed on the shop and the monitor's
alert for it 59 seconds later, and the Stop button ending the monitor. The minute of waiting
plays four times faster; the clock in the status bar shows the real time. The quick settings row
and the carrier name are blurred.

The manifest gives the same reason in `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`, which Android asks of a
`specialUse` service.

## Content rating questionnaire

Category: **Utility, productivity, communication or other**. Everything else answers no: no
violence, no sexuality, no profanity, no drugs, no gambling, no user-to-user communication, no
sharing of location, no purchases inside the app. Expected outcome: rated for everyone (PEGI 3 /
IARC 3+).

## Other declarations

| Question | Answer |
| --- | --- |
| Ads | No ads |
| In-app purchases | None |
| Target audience | 18 and over (a tool for merchants) |
| Designed for families | No |
| News app | No |
| Government app | No |
| Financial features | Payments: in-person card payments through Stripe Terminal (Tap to Pay on Android and Bluetooth or internet readers), for the merchant's own shop. The app is not a bank, wallet or lender; Stripe is the processor |
| Health, COVID | No |
| Data deletion URL | The privacy policy URL; its "Deleting your data" section explains how |

## Release

**To do before the next release** (the first with the store monitor, app 95ae099): in Play Console,
App content > Foreground service permissions, declare **Special use** with the two texts of
[Foreground service declaration](#foreground-service-declaration) and the video link
https://youtu.be/xhpWMeYBRdE. Play refuses an upload that adds FOREGROUND_SERVICE_SPECIAL_USE
without it. Check the Data safety answers against the notes above (notifications are now shown).
Remove this paragraph once declared.

- Track: **open testing** first, per the plan, then production.
- The artifact is the `play-aab` produced by the CI workflow on every push to `main`. Download it
  from the run's artifacts.
- `versionCode` is the GitHub Actions run number, so it rises on its own and is never reused.
  `versionName`, what merchants see, is the major.minor of `package.json` followed by that run
  number (1.0.16), so every upload shows a new number. Raise the minor or major in `package.json`
  for a release worth it; the run number is never reset.
- The APK published on the `android-latest` release is the same build, for sideloading. Play takes
  the AAB.

## Countries and pricing

Free, all countries, no restriction. There is nothing region specific in the app: it follows the
currency, the language and the tax rules of the shop it is connected to.
