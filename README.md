# Xevon

The Xevon website. Static HTML, CSS and JavaScript. Accounts use Supabase for login and profiles.

## Pages

- `xevon-site/index.html` — home, features and pricing
- `xevon-site/download/` — download page
- `xevon-site/account/` — account page
- `xevon-site/buy.html` and `xevon-site/free.html` — key pages

## Run locally

```bash
node tools/serve-xevon.mjs
```

Open http://localhost:3000.

## Publish

The `Publish the Xevon site` workflow sends `xevon-site` to GitHub Pages.
In the repository, open Settings > Pages and set Source to **GitHub Actions**.

## Accounts

The account page uses Supabase Auth. Names, roles and the team list come from a `profiles` table.

- Site config: `xevon-site/account/account-config.js` holds the project URL and the publishable key. These are public values.
- Database: run `supabase/xevon-accounts.sql` once in the Supabase SQL Editor before the new account page goes live. It is safe to run again and makes profiles for accounts that already exist.
- Login URLs: in Authentication > URL Configuration, set the Site URL to `https://opiumyyy.github.io/Xevon/account/`. Add `https://opiumyyy.github.io/Xevon/**` and `http://localhost:3000/**` to Redirect URLs.
- Email: the built-in Supabase email sender is for tests only (2 emails per hour). For now, turn off **Confirm email** in Authentication > Sign In / Providers > Email, or add your own SMTP sender first.

Never put the Supabase secret key (`sb_secret_...`) or the database password in this site.
