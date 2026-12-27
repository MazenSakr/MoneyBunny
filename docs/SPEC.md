# MoneyBunny — Product & Technical Spec (v0.2, Phase 1 built)

A personal, Android-only, local-first money manager built on envelope budgeting.
All amounts are EGP, stored as integer **piasters** (1 EGP = 100 pt).

---

## 1. Core concepts

### 1.1 Accounts — *where* money physically is
| Account | Type | Notes |
|---|---|---|
| Al Ahly | `bank` | Main account. Salary lands here. |
| Thndr | `brokerage` | Money is transferred here only to be invested. |
| Cash | `cash` | Physical cash. |
| Credit Card | `credit_card` | Balance is normally ≤ 0 (money owed). |

Accounts are user-defined (add/rename/archive). Users can **reconcile** an account: enter the real balance and the app posts an `adjustment` for the difference.

### 1.2 Wallets — *what* money is for
User-defined, nothing hardcoded. Seeded on first run with:

| Wallet | Share |
|---|---|
| Donations | 15% |
| Living Expenses | 15% |
| Fun & Wellbeing | 15% |
| Personal Upgrades | 15% |
| Life Milestones | 20% |
| Savings | 20% |

### 1.3 Buckets — the states money can be in inside a wallet
| Bucket | Real or virtual | Meaning |
|---|---|---|
| `liquid` | real | Cash you actually hold, in some account. |
| `pending` | virtual | Expected income that's due but not yet confirmed. |
| `lent` | virtual | Owed to you by a contact. |
| `fronted` | virtual | Owed to this wallet by *another wallet* (see §2.3). |
| `owed_internal` | virtual (−) | This wallet owes other wallets (see §2.3). |
| `owed` | real (−) | You owe a contact (they paid for something of yours). |
| `soft_invested` | real | Invested but easy to access (e.g. Thndr funds). |
| `hard_invested` | real | Locked (e.g. an Al Ahly certificate). |

**Invariant:** Σ `liquid` across all wallets = Σ balances of all accounts (the credit card counts as negative).

### 1.4 Headline numbers (Home)
- **Spendable** = liquid + pending + fronted − owed_internal. This is what a wallet lets you spend.
- **Accessible** = Spendable + soft_invested.
- **Net worth** = Σ every bucket across every wallet. Internal fronting cancels out; the credit card is already reflected in liquid.

---

## 2. Money rules

### 2.1 Distribution plan (global, versioned)
- There is one plan that applies to **all** income. It's an ordered list of lines: `fixed` amounts first, then `percent` of what's left, then one `remainder` wallet that absorbs any leftover and rounding.
- Validation: percentages must add up to 100% **unless** a remainder wallet is set.
- Editing the plan creates a **new version**. Past income keeps the version it was split with.
- Rounding uses the largest-remainder method, so the split always adds up to the exact piaster.

### 2.2 Income
- **One-time** or **recurring** (monthly on day N, weekly, every N days, yearly). Salary is seeded as monthly on the 5th.
- Each recurring income has a mode: **auto** or **confirm**. Default is confirm.
- On its due date, an occurrence is created and split by the plan into each wallet's `pending` bucket.
- **Confirm:** you can edit the amount, date and account. If the amount changed, it is **re-split by the same plan** and the pending amounts are replaced by liquid.
- **Write off** (late income that never came): the pending amounts are reversed. Requires confirmation.
- **Direct deposit:** adds cash straight to one wallet, bypassing the plan.

### 2.3 Spending, overdraft and virtual money
An expense comes from one wallet and needs: amount, category, account, date and an optional note.

**Hard rule:** you can never spend more than the **total liquid across all wallets**. The app enforces this for manual entries. Entries that reflect reality (auto bills, SMS-confirmed transactions) are never blocked, only flagged for a reconcile.

When the wallet's own liquid covers the expense, it simply drops.

When it doesn't (for example the wallet is relying on pending salary, or is going negative):
1. The wallet's own liquid is used first.
2. The **shortfall** is fronted by the other wallets, **in proportion to their liquid balances**. Those wallets lose liquid and gain an equal `fronted` claim.
3. The spending wallet's `owed_internal` grows by the shortfall.

> Example: Fun has 0 liquid and 1,500 pending. You spend 300 from Fun.
> Living (liquid 2,000) and Savings (liquid 4,000) front 100 and 200.
> Fun: owed_internal −300, so its Spendable goes 1,500 → 1,200.
> Living: liquid −100, fronted +100 (net unchanged). Savings: liquid −200, fronted +200.

**Settlement:** whenever liquid enters a wallet that has `owed_internal` (confirmed income share, a deposit, a refund, a rollover), that liquid first repays the wallets that fronted it, pro rata. Their `fronted` turns back into `liquid`.

This is how **negative balances carry forward in the same wallet**: a negative wallet is simply one whose owed_internal exceeds its liquid and pending.

### 2.4 Transfers
- **Wallet → wallet:** moves liquid between wallets. Accounts are untouched.
- **Account → account:** for example Ahly → Thndr, Ahly → Card payment, or an ATM withdrawal (Ahly → Cash). Wallets are untouched.

### 2.5 Lending (you → contact)
- The amount comes out of **all wallets, in proportion to their liquid balances**. Wallets at or below zero contribute 0.
- Each wallet's liquid is converted into `lent`. The account the cash left from is recorded.
- **Repayments**, including partial ones, return to the wallets in the **original ratio**, turning `lent` back into `liquid`.
- **Write-off** converts the remaining `lent` into an expense under category "Bad debt". Requires confirmation.

### 2.6 Owing (contact → you)
- For when someone paid for something of yours. You record it as an expense from wallet X, category Y, and no account is charged. Wallet X gets an `owed` entry (−).
- **Paying them back:** liquid and the account are debited, and `owed` is cleared.
- Optional due date with a reminder.
- Contacts are just a name. A contact's screen shows the net balance and history.

### 2.7 Recurring bills
- Amount, wallet, category, account and a recurrence rule. Mode is **auto** (posted on the due date) or **confirm**.
- Confirming a bill lets you edit the amount.

### 2.8 Installments
- Fields: total amount, optional **down payment**, number of installments, frequency, start date, wallet, category, account (can be the card), and mode (**auto-mark-paid** or **confirm**).
- The down payment posts immediately as a normal expense.
- The rest is split into N equal installments, with any piaster remainder added to the last one. Each installment posts as an expense when it comes due.
- Future installments appear as **commitments** in the wallet's view and on the timeline, and will feed forecasts.

### 2.9 Credit card
- Spending on the card charges the wallet **immediately**: wallet liquid goes down and the card account goes down. No fronting is needed beyond the normal rules.
- **Statement:** once SMS reading exists (Phase 2), the statement-closing SMS sets the amount due. Until then you enter it by hand.
- **Payment:** a recurring schedule on the **25th**, account → account (Ahly → Card), for the latest statement amount. Mode is auto or confirm. It is a transfer, so it doesn't charge any wallet twice.

### 2.10 Investments
Each investment is its own record. It belongs to one wallet and lives in one account (Thndr for funds, Ahly for certificates). Hard-invested cash can be spread over any number of bonds or certificates, each with its own principal, rate, term, payout frequency, payout account and auto/confirm mode.

| | Soft | Hard |
|---|---|---|
| Example | Thndr money market fund | Al Ahly certificate |
| Bucket | `soft_invested` | `hard_invested` |
| Rate | Annual %, **returns reinvested automatically**. The value compounds monthly as a projection | Annual %, simple interest |
| Term | none | start date, **maturity date** |
| Payouts | when you redeem | schedule: monthly / quarterly / at maturity |

- **Invest:** wallet liquid → invested bucket. If it's held at Thndr, first transfer Ahly → Thndr.
- **Revalue (soft):** you enter the current value. The difference is stored as unrealized gain or loss. It's displayed only and doesn't move wallet money.
- **Redeem (soft, full or partial):** the principal returns as liquid to its wallet. Any **profit goes through the distribution plan as income**; a loss is booked against the owning wallet.
- **Hard payouts:** generated as an income schedule (principal × rate × period) that **goes through the distribution plan**, with mode auto or confirm. At maturity the principal returns as liquid to its wallet.
- **Early break (hard):** allowed, with an optional penalty that is booked as an expense.

### 2.11 Monthly rollover (optional, off by default)
- Budget cycle = **calendar month**.
- Each wallet can optionally name a target wallet. On the 1st, that wallet's **positive** liquid (after settlement) moves to the target as a `rollover` transfer.
- Negative balances are never rolled over; they stay in the same wallet (§2.3).

### 2.12 Categories
- One global list that you can add to, rename, archive and give an icon. It's seeded with sensible defaults.
- An expense has exactly one wallet and one category. When you pick a category, the app suggests the wallet you used most often with it, and vice versa.

---

## 3. Ledger (append-only)

Every money movement is a journal **entry** with one or more **postings**. Balances are always derived: `SUM(postings)` grouped by wallet/bucket or by account.

- **Entry types:** `income`, `expense`, `deposit`, `transfer_wallet`, `transfer_account`, `lend`, `lend_repay`, `lend_writeoff`, `owe`, `owe_repay`, `front`, `settle`, `invest`, `revalue`, `redeem`, `payout`, `rollover`, `adjustment`, `opening_balance`, `reversal`.
- **Edits are never in place.** Editing posts a `reversal` of the original and then a new entry linked to it (`replaces_entry_id`). Deleting posts only a reversal.
- **Lifecycle events** are logged in an `events` table with timestamps: occurrence created, auto-posted, confirmed (with original vs. confirmed amount), written off, snoozed, SMS matched.
- Each entry has `occurred_at` (when it happened in real life) and `recorded_at` (when you logged it). That lets the app analyse how promptly you log things.
- Config tables (wallets, plan, schedules, categories) can change, but every change is written to an `audit_log`. The plan is fully versioned.

### 3.1 Schema sketch (SQLite / Drizzle)
```
accounts(id, name, type, created_at, archived_at)
wallets(id, name, icon, color, sort, rollover_to_wallet_id, created_at, archived_at)
categories(id, name, icon, created_at, archived_at)
contacts(id, name, created_at, archived_at)
plan_versions(id, created_at)
plan_lines(plan_version_id, wallet_id, kind[fixed|percent|remainder], value, sort)

schedules(id, kind[income|bill|installment|card_payment|investment_payout],
          name, amount, rule_json, start_date, end_date, count,
          mode[auto|confirm], wallet_id, category_id, account_id,
          to_account_id, investment_id, installment_plan_id, created_at, archived_at)
occurrences(id, schedule_id, due_date, expected_amount, status, entry_id)   -- unique(schedule_id, due_date)

installment_plans(id, name, total, down_payment, n, wallet_id, category_id, account_id)
investments(id, name, kind[soft|hard], wallet_id, account_id, principal, rate_bp,
            start_date, maturity_date, payout_rule_json)
loans(id, contact_id, direction[lent|owed], due_date)

entries(id, type, occurred_at, recorded_at, note, category_id, contact_id,
        occurrence_id, loan_id, investment_id, replaces_entry_id, reverses_entry_id,
        plan_version_id, sms_id)
postings(id, entry_id, wallet_id NULL, bucket NULL, account_id NULL,
         counter_wallet_id NULL, amount)            -- signed piasters
events(id, kind, ref_table, ref_id, payload_json, at)
audit_log(id, table, row_id, before_json, after_json, at)
-- Phase 2
sms(id, address, body, received_at, parsed_json, status)
merchant_rules(id, pattern, wallet_id, category_id, account_id, hits)
```

### 3.2 Scheduling engine
- When the app opens, and once a day via a background task, the app catches up: every occurrence due up to today is created. This is **idempotent**, because `unique(schedule_id, due_date)` prevents duplicates.
- **Auto** occurrences post immediately.
- **Confirm** occurrences go to the **Needs attention** queue and trigger a local notification.

---

## 4. Screens

Spotify-style: flat surfaces, dense rows, big bold numbers, section headers, a bottom tab bar and bottom sheets. **Minimal cards.** Groups are separated by spacing and hairline dividers, not boxed tiles.

**Tabs:** Home · Wallets · ＋ · Activity · More

1. **Home**
   - A large **Spendable** number, with Accessible and Net worth on one line underneath.
   - A **Needs attention** list: incomes to confirm, bills and installments to confirm, card payment, overdrawn wallets, and (Phase 2) SMS inbox items.
   - The wallet list: one row per wallet with name, spendable, and a thin bar showing this month's spending.
   - Upcoming in the next 14 days.
2. **Wallet detail**
   - A breakdown by bucket.
   - This month's in/out, a category breakdown, and commitments (upcoming installments and bills).
   - Activity, rollover target, and edit.
3. **＋ (action sheet)**
   - Expense, Income, Deposit to wallet, Transfer, Lend / Owe, Repay, Invest / Redeem, Installment, Bill.
   - The expense form is optimised for speed: amount keypad first, then wallet and category chips, then account, then save.
4. **Activity:** an infinite ledger feed with filters for wallet, category, account, type, contact and month. The entry detail shows postings, linked reversals and lifecycle events.
5. **More**
   - Accounts & Reconcile, Distribution Plan, Schedules (incomes, bills, card payment), Installments, Investments, Contacts & Loans, Categories, Monthly report.
   - Settings: export and import (JSON plus CSV), database backup file.

**Confirm sheet:** a shared sheet for every occurrence. It shows the expected amount and has an editable amount, date and account, with buttons for **Confirm**, **Snooze** and **Write off**.

### 4.1 Theme (dark only — no light mode)
| Token | Value |
|---|---|
| bg | `#0D1117` |
| surface | `#161B22` |
| surface-2 | `#21262D` |
| border | `#30363D` |
| text | `#E6EDF3` |
| text-muted | `#8B949E` |
| accent | `#FF2D87` (hot pink) |
| positive | `#3FB950` |
| negative | `#F85149` |
| virtual | text-muted, dashed underline / striped bar |

---

## 5. Tech stack
- Expo (latest stable SDK), TypeScript, **development build**. No Expo Go, because Phase 2 needs a native module.
- expo-router, expo-sqlite + Drizzle ORM (with migrations), Zustand, react-native-reanimated, @gorhom/bottom-sheet, a chart library for reports.
- expo-notifications and expo-background-task for schedules.
- **Domain engine in pure TypeScript** (`src/domain`): allocation, splitting, fronting and settlement, schedule expansion, and balances. Unit-tested with Jest, since this is where bugs would cost real money.
- APK built with `eas build --local -p android --profile preview`, or Gradle directly.

```
src/
  domain/     # pure logic + tests (money, allocate, plan, ledger, schedules)
  db/         # drizzle schema, migrations, repositories
  app/        # expo-router screens
  ui/         # theme, primitives (Row, Amount, Sheet, Keypad)
  native/     # Phase 2: SMS module (Kotlin, Expo Modules API)
```

---

## 6. Phases
1. **Phase 1 — Core**
   - Everything in §1–4.
   - Onboarding: enter each account's current balance, then **set each wallet's balance by hand**. A shortcut fills them in using the plan percentages. This posts `opening_balance` entries.
2. **Phase 2 — Al Ahly SMS**
   - Native module that reads the SMS inbox (READ_SMS) plus a receiver for new messages.
   - Parsers written together from your real message history.
   - An **Inbox** where you confirm or label each draft transaction.
   - **Merchant rules:** a label you give a merchant is suggested next time.
   - The card statement SMS sets the amount of the card payment due.
   - SMS can be matched to existing pending occurrences, for example "salary arrived" confirms the pending salary.
3. **Phase 3 — Insights**
   - Forecasts: projected balances from schedules, installments and investment payouts, plus spending trends from history.
   - Habit analytics.
   - Home-screen widget.

---

## 7. Decisions log
- **Fronting** (§2.3): other wallets front a shortfall **in proportion to their liquid**, the same as lending.
- **Opening balances:** set by hand per wallet.
- **Soft investments:** returns are reinvested. Profit is realised through the plan only when you redeem.
- **Hard investments:** one record per bond or certificate, each with its own rules.
- **Rollover:** optional per wallet, off by default.
- **Web build:** used only for screenshots during development. The target is a sideloaded Android APK.
- **Safe to spend (cushion).** The Home hero answers "if income is late, am I covered until the end of next month?" Two tiers. *Everyday* is everyday + essentials wallets' real money (liquid + fronted + internal and external claims, with pending income excluded). *Reserve* is reserve wallets plus soft investments' current value. Needs are due and upcoming bills and installments until the end of next month, plus essential spending: the 3-month average of essentials wallets, with the rest of this month and all of next counted. Safe to spend = everyday − needs. Status is covered, tight (<15% of needs left), reserve (only savings cover it) or short. Runway = (everyday + reserve) / (monthly recurring bills + essentials average). The credit card is excluded because purchases already debit wallets. Wallet `role` was added in migration 0005, and default roles are Donations, Life Milestones and Savings as reserve and Living Expenses as essentials.
- **Investing past a wallet's cash.** A new investment or soft top-up bigger than the wallet's liquid asks first ("Savings is short · Invest anyway"). Once confirmed, the shortfall is fronted like any other, and the wallet repays it from its next income. Investments already owned before the app never ask, because no cash moves. Wallet-to-wallet transfers still need the cash in the source wallet.
