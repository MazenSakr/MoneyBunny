# MoneyBunny 🐰

A personal money manager for Android, built on envelope budgeting. Every pound belongs to a wallet. Income is split across wallets by your distribution plan, and expenses come out of a wallet. Everything you log is append-only, so the full history of your money habits is kept.

The full product and technical spec is in [`docs/SPEC.md`](docs/SPEC.md).

## What's in Phase 1

- **Wallets** with liquid cash and virtual cash: expected income, money lent out, internal fronting, soft and hard investments.
- **Distribution plan** (global and versioned): fixed amounts first, then percentages, then one wallet takes the remainder.
- **Income**, one-time or recurring, either split by the plan or marked to go straight into one wallet. Both count as income in reports. When recurring income is due it becomes virtual cash until you confirm it. You can edit the amount when you confirm, and it's re-split by the same plan.
- **Spending virtual money:** when a wallet's own liquid cash can't cover an expense, the other wallets front the difference in proportion to their liquid cash. The wallet repays them automatically from its next income. Going past your total liquid cash (spending ahead on the card) asks first. Investing or topping up more than the wallet holds also asks first, then fronts the rest the same way; moving money between wallets still needs the cash in the wallet.
- **Lending** draws from every wallet in proportion to its liquid cash. Repayments go back in the same ratio, and you can write off what's left. Each open loan appears on the + sheet as "*Name* paid me back". A bank message can also be logged as a loan ("Lent it to someone"). The app then remembers the bank's name for that person, so their next transfer in is offered as a repayment. You can also track what you owe ("someone paid for me", borrowing cash).
- **Credit card:** card purchases charge the wallet immediately, and the monthly payment on the 25th is a transfer between accounts. If the statement isn't paid in full by its due date, or a payment comes up short, the app flags it as a **serious issue**, because the bank charges interest on the unpaid amount. The interest itself isn't modelled.
- **Recurring bills and installment plans** (with down payments). Each one is either automatic or asks you to confirm.
- **Investments:** soft (accessible, returns reinvested) and hard (individual bonds and certificates, each with its own rate, term and payout schedule; payouts go through the plan).
- **Accounts** (Al Ahly, Thndr, Cash, Credit Card) with reconcile.
- **Categories** you can add to. The app learns which wallet you usually use with each category.
- Optional monthly **rollover** of a wallet's leftover cash into another wallet.
- **Safe to spend** (the number on Home): what your everyday money leaves once everything you'll need until the end of next month is paid, assuming no income arrives. Needs are unpaid and upcoming bills and installments, plus your usual essential spending (the 3-month average of *essentials* wallets). Expected income, money lent out and locked bonds don't count. Reserve wallets and soft investments are a second line, so the verdict reads *covered*, *tight*, *covered only by savings* or *short*. Tap it for the breakdown, monthly fixed costs and runway. Each wallet has a role (*everyday*, *essentials* or *reserve*) that you set in its settings. The credit card isn't counted because card purchases already left the wallets.
- **Checks against your bank:** Al Ahly debit messages state your balance, so the account screen compares it with the app (allowing for messages still in the inbox) and offers to match it when they differ. Enter a card's credit limit and it gets the same check: what you owe is the limit minus the available limit in the latest message, minus what installment purchases on the card still hold (the bank blocks the full price on day one and releases it as each installment is billed). Card messages also show when the limit moves more than the messages explain (such as foreign-currency fees posted days later with no SMS), the app shows the gap and lets you log it as a fee. Accounts below zero, drift and card gaps all appear under *Needs attention*.
- **Safer inbox:** before you ignore a message with real money in it, the app asks first and offers to link it to an expense you logged by hand. A card hold and its refund (e.g. Uber's EGP 5 check) are recognised and ignored together. A debit "purchase" can be marked as a cash withdrawal for ATMs that carry a shop's name, and the app remembers that ATM next time.
- **Your usual (templates):** learned from what you log, and from your labeled bank history, ranked by how often and how recently you use them. They appear on Home, at the top of the Add sheet and on the widget, where one tap logs at the typical amount, with Undo. When the bank's SMS arrives, the inbox links it to what you logged and corrects the amount if it differs.
- **Home-screen widget:** shows Safe to spend with a coloured status dot and Spendable below it, plus your wallets when the widget is tall enough, a badge for anything needing attention (red if the card isn't paid in full), and a **+ Expense** button. It's resizable, refreshes on every change and every 30 minutes, and can hide amounts (*Settings → Home-screen widget*). Built with `react-native-android-widget`; see `src/widget/`.
- **App lock:** a 4- or 6-digit PIN, stored only as a salted hash in Android's secure storage, with optional fingerprint unlock. It locks on launch and after 30 seconds in the background, and repeated wrong guesses trigger lockouts.
- **Monthly report**, net worth, activity search, JSON backup and restore, CSV export, and due-date reminders.

## Phase 2 (in progress): bank messages

- **Native SMS reader** (`modules/sms-reader`, Kotlin, read-only). It only reads the senders you pick in *Settings → Bank messages*.
- **Inbox:** every new bank message becomes a draft. You can log it as an expense, income or deposit, confirm a matching expected income or bill, set the card statement, or ignore it.
- **Merchant memory:** once you label a merchant, its wallet, category and title fill in automatically the next time. The app also learns which account or card each last-four-digits number belongs to.
- **Al Ahly templates** (`src/domain/smsAhly.ts`), built from a real export of 1,000 messages. They match 100% of that export: credit card purchases (EGP and USD), refunds, statements, reminders, payments and installment conversions; debit card purchases and ATM withdrawals; InstaPay out, in and reversals; IPN payments; incoming credits; and OTPs and notices, which are filtered out. USD card charges get their EGP amount from the drop in available limit.
- **Senders linked to incomes:** confirming a recurring income, such as Salary, from a bank message links that sender to it. Later transfers from them are suggested as that income whenever it's due, at any amount, but you always choose. Any incoming payment can become a monthly income with *Make it a recurring income*. When a fixed income changes (a raise), confirming it offers to make the new amount the expected one.
- **Your own accounts as recipients:** an InstaPay transfer to or from your own name can be booked with one tap as a move to or from Thndr, not spent and not income. The app remembers this for that recipient.
- **Built-in merchant hints** (`src/domain/merchantHints.ts`) pre-categorize common Egyptian merchants until you label them yourself. They covered 56% of spending messages in the export.
- **Spending history:** bank messages from before you installed the app become reference history, for reports and later forecasts. They never touch your balances, because your opening balances already include them. The first check imports your whole history, or you can load an SMS Exporter CSV. Label each merchant once in *More → Spending history* and every past transaction from it follows, along with its future bank messages.
- **Labeling export:** *Settings → Bank messages → Export messages for labeling* produces a JSON file for refining the templates. A generic English and Arabic parser remains as the fallback for new formats.

## Tech

Expo SDK 58 · React Native 0.88 · TypeScript · expo-router · expo-sqlite + Drizzle ORM · Zustand · Vitest.

```
modules/
  sms-reader/  local Expo native module (Android) that reads the SMS inbox
src/
  domain/    pure logic: money, allocation, plan splits, recurrence, interest, SMS parsing
  db/        Drizzle schema + generated SQL migrations
  services/  ledger engine (postings, fronting/settlement), operations, scheduling, read models
  app/       expo-router screens
  ui/        theme + components
  lib/       db instance, store, notifications, backup
```

All money is stored as integer piasters. Balances are never stored; they're always summed from the append-only `postings` table. Edits and undos post reversal entries instead of changing anything in place.

## Develop

```bash
npm install
```

```bash
npm test
```

```bash
npm run typecheck
```

Run on a phone or emulator (needs Android Studio / the Android SDK and JDK 17):

```bash
npx expo run:android
```

After changing `src/db/schema.ts`, regenerate the migrations:

```bash
npm run db:generate
```

## Build the APK

**Option A: in the cloud (no Android SDK needed).** You need a free Expo account. The build ends with a link to download the APK.

```bash
npx eas-cli@latest build -p android --profile preview
```

**Option B: locally** (needs the Android SDK and JDK 17):

```bash
npx expo prebuild -p android
```

```bash
cd android && ./gradlew assembleRelease
```

The APK is written to `android/app/build/outputs/apk/release/app-release.apk`. Copy it to your phone and install it. You'll need to allow installs from unknown sources.

## Roadmap

- **Phase 2:** refine the templates as new formats appear.
- **Phase 3:** forecasts and habit analytics. The home-screen widget is done.

## License

MIT. See [`LICENSE`](LICENSE).
