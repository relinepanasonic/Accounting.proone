# Selling Fefe + Oli + Meta Ads as one product

Written 1 January 2027. Updated 2 January 2027: Stage 1 and the client part of Stage 2 are built (see "What is built").

## The offer

One login for the client, three parts:

| Part | What the client gets | Ready for a second client? |
|---|---|---|
| Fefe (Sales) | Answers WhatsApp leads, books meetings, keeps the pipeline | No |
| Oli (Admin) | Sends reports to the client's own customers or stores | No. Her reports are built from our own data (Dashboard Prof and Reline) |
| Meta Ads Auto-Pilot | Diagnoses ads, then pauses or scales them by rules, daily at 09:00 WIB | Partly. It has clients and a client login, but one Meta token for everyone |

**The reason to buy all three:** the Meta Ads app already has a webhook that accepts a WhatsApp lead or sale with the ad it came from. Connect Fefe to it and the client sees which ad produced paid orders, not only which ad produced clicks. The ERP does not call that webhook yet.

## What is built (2 January 2027)

- **Clients page** in the chat dashboard: add a client, choose the number, add people, set the monthly AI limit, pause, open their dashboard.
- **Each client is a separate company** in the database (`is_client`), with its own chats, products, prices, documents and bot settings. Our reports, crons and finance screens leave these companies out.
- **Number, both ways:** Fefe's number with a code in the link (the customer stays with that client for 30 days), or the client's own number with its key encrypted in Supabase Vault. An own number without a key sends nothing; it never falls back to ours.
- **Knowledge per client:** a product and price list plus documents. Short lists are given to the AI whole; long ones are searched per question.
- **Sign-in without a password:** only people on the client list. Oli sends a one-time link to the WhatsApp number on the list. A client user opens the chat dashboard only, never the ERP.

- **Digital Ads per client:** paste the client's Workspace Secret on the Clients page and confirm the name. New leads (with the [REF-...] tag of the ad) and sales written down with the Sold button go to that client there. Nothing is matched by name, and customers' phone numbers are not sent.

Not for clients yet: photos, broadcasts, meetings, pipeline, flows, Instagram and Messenger, Oli's reports, Meta Ads, billing.

## What blocked a second client on 1 January

Points 1, 2, 5 (limits, not billing) and 6 are solved by the work above.


1. **Everyone lands in one company.** `salesWorkspaceId()` in `src/lib/chat/auth.ts` takes the first active sales number and puts every user there. Other files repeat the same lookup.
2. **One WhatsApp key for the whole server.** `FONNTE_TOKEN_SALES` and `FONNTE_TOKEN` are single settings, used in about 12 files. A second client's messages would go out from OUR number. This is the most dangerous one.
3. **One Meta token.** `META_PAGE_TOKEN` here and `META_ACCESS_TOKEN` in the Meta Ads app are also single settings.
4. **Our own names are in the code.** Alerts go to "Nico" and "Herlan", and Fefe's default script, cold-lead lessons and meeting assignment are about Prof Toko Online.
5. **No plans, limits or billing.** Nothing stops one client from using unlimited AI replies at our cost.
6. **A client login could open the ERP.** Roles are shared. A client made `superadmin` of their own company would also get the finance screens for that company. They need a role for the chat product only.

Already good: every WhatsApp and chat table has a company id, and the database rules only show rows to finance roles of that company. But the server code uses the master key, which skips those rules, so each query must filter by company itself.

## Build order

Each stage can go live without changing anything for Prof Toko Online.

**Stage 1. Separate the clients (built)**
- Find the company from the person's own membership. With more than one, they pick. The founder can switch.
- A `chat_member` role that opens the chat dashboard and nothing in the ERP.
- One `sendAs(company, number)` function that every send goes through. No key for that company means no send. It never falls back to ours.
- Keys stored encrypted (Supabase Vault is already installed), written once and never shown again.
- Tests that company B can't read or send as company A, for every chat route.

**Stage 2. Make the assistants configurable**
- Per client: name, company name, script, working hours, who gets alerts, who takes meetings, which of Fefe and Oli is on.
- Move the Prof Toko Online text out of the code into our own settings.
- Oli gets a general report source. First version: the client's Meta Ads results and Fefe's sales numbers, sent weekly to the client's own WhatsApp.

**Stage 3. Connect Meta Ads**
- Each client connects their own Meta account by login, replacing the shared token.
- Fefe reports each lead, quote and closed deal to the existing webhook, with the ad it came from.
- A third switch in the dashboard next to Fefe and Oli: Ads.

**Stage 4. Sell it**
- Plans with limits (numbers, users, AI replies per month, ad accounts), a usage counter, and a stop when a client is over the limit or unpaid.
- Setup screens, so a new client can be added without a developer.
- Invoices from this ERP first. Online payment later.

Start with one friendly pilot client after Stage 2. New Wave Live Specialist is a good candidate: it is already a company in this database.

## Risks to settle before selling

- **WhatsApp account.** Fonnte is not WhatsApp's official API, so a client's number can be blocked. Offer the official API to paying clients, or state the risk in the contract.
- **Meta approval.** Managing other businesses' ad accounts through our app needs Meta's app review. Apply early, because the timing is not in our hands.
- **Automatic spending.** Auto-Pilot can pause or scale real budget. Keep approval mode as the default and set a maximum budget per client.
- **Personal data.** We would hold our clients' customer chats. The contract, privacy page and deletion process must cover that (Indonesia's UU PDP).

## Decisions for Nico

1. Who supplies the WhatsApp number and Fonnte account: the client, or us for a fee?
2. Is Meta Ads included in every package or only the top one?
3. Setup fee, monthly price, and the AI reply limit per package.
4. Product name and address. Clients should probably not sign in at profesoronline.id.
