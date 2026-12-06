# SMM Panel setup

This project adds SMM Panel v2-style commands to the WhatsApp bot. The bot uses the provider's `services`, `balance`, and `add` actions. Configure the provider/API and payment details in your hosting platform's environment variables (Railway Variables, Render Environment, etc.). Do not commit real API keys or payment credentials to Git.

## Required and optional environment variables

```env
SMM_API_URL=https://your-provider.example/api/v2
SMM_API_KEY=your_private_provider_api_key
SMM_ADMIN_NUMBERS=923001234567
EASYPAISA_NUMBER=03XXXXXXXXX
JAZZCASH_NUMBER=03XXXXXXXXX
JAZZCASH_ACCOUNT_NAME=Account Holder Name
SMM_CURRENCY=PKR
SMM_PROVIDER_CURRENCY=USD
SMM_PRICE_MULTIPLIER=280
```

`SMM_API_URL` must be HTTPS. `SMM_ADMIN_NUMBERS` is a comma-separated list of WhatsApp numbers allowed to approve/reject payment requests; the paired bot owner and configured `OWNER_NUMBERS` are also allowed. `!addfunds` displays the configured Easypaisa number and/or JazzCash details. The supplied defaults are JazzCash number `03244378794` and account name `SUMMERA AKHTAR`; override them with `JAZZCASH_NUMBER` and `JAZZCASH_ACCOUNT_NAME` if they change. Easypaisa is optional and can be set with `EASYPAISA_NUMBER`.

Provider service rates are normally quoted per 1,000 units. The bot shows customer-facing rates and calculates order charges as `provider rate × quantity ÷ 1,000 × SMM_PRICE_MULTIPLIER`. Set the multiplier to convert the provider's rate currency into your customer wallet currency and apply any desired markup. For example, if the provider rate is USD and you charge PKR, set an appropriate USD-to-PKR conversion/markup multiplier. `SMM_CURRENCY` labels the wallet and displayed customer price; `SMM_PROVIDER_CURRENCY` is a fallback label for the provider's `!balance` response.

## Commands

- `!services [page]` — live provider services, IDs, price per 1,000, and min/max quantities; 15 services per page.
- `!order <service_id> <link> <quantity>` — places the provider order and deducts its calculated price from the customer's wallet. Failed API orders are refunded automatically.
- `!balance` — checks the provider/reseller API balance. This is separate from a customer's wallet.
- `!catalog` — displays the supplied customer price menu and special offers.
- `!wallet` — checks the customer's wallet balance.
- `!addfunds <amount>` — creates a PKR top-up request and shows configured payment numbers. The customer must send a screenshot image in the same private chat.
- `!fundpending`, `!fundapprove <request_id>`, `!fundreject <request_id> [reason]` — admin-only review commands.

The bot also continues to accept its configured command prefix (normally `.`), e.g. `.services`, alongside `!` for the SMM commands.

The customer price catalogue is informational; `!order` uses live provider service IDs and the configured provider-rate multiplier. Special services without provider IDs are not submitted through `!order`.

## Persistence and review flow

Payment requests and wallet balances are stored in `DATA_DIR/smm-store.json` (default: `data/db/smm-store.json`). Mount a persistent volume at `DATA_DIR` so balances survive restarts/redeploys. A screenshot changes the request to pending review and is sent to configured admins. Only an admin's approval command credits the wallet; repeated approval cannot credit the same request twice. The bot does not verify transfers automatically, so the admin should verify the received payment independently before approval.
