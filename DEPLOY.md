# Deploy to Cloudflare

Do this after testing locally. The app runs as one Worker with a D1 database; both exist on the
Workers Free plan.

## 1. Create the database

```sh
npm install
npx wrangler login
npx wrangler d1 create deep-work-tasks
cp wrangler.jsonc wrangler.prod.jsonc
```

- If the create command offers to edit your config, say no.
- Put the printed `database_id` into `wrangler.prod.jsonc`. Git ignores that file.

## 2. Deploy

```sh
npx wrangler d1 migrations apply deep-work-tasks --remote -c wrangler.prod.jsonc
npm run build
npx wrangler deploy -c wrangler.prod.jsonc
```

The command prints your `https://…workers.dev` address.

## 3. Set three new keys

Make a different one for each, and save them in your password manager. Do not reuse the local ones.

```sh
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
npx wrangler secret put APP_KEY -c wrangler.prod.jsonc
npx wrangler secret put CLAUDE_KEY -c wrangler.prod.jsonc
npx wrangler secret put CAPTURE_KEY -c wrangler.prod.jsonc
```

| Key | Used by | Allows |
| --- | --- | --- |
| `APP_KEY` | you, to sign in | everything |
| `CLAUDE_KEY` | the Claude connector | read, add, edit, complete |
| `CAPTURE_KEY` | the iOS Shortcut | adding to the Inbox |

Until `APP_KEY` is set, nobody can sign in.

## 4. Connect your devices

### Desktop

- Open the address and sign in.
- In Deep Cycle settings, under **Deep Work Tasks**, replace the local address with this one.
- Tasks made while testing locally do not move by themselves. To keep them, use
  **Settings → Download backup** locally and **Restore a backup** online.

### iPhone

- Open the address in Safari, tap **Share**, then **Add to Home Screen**.
- Open it from the Home Screen and sign in there.

### iPhone share sheet (optional)

In the Shortcuts app, make a shortcut named **Add to Deep Work**:

1. Turn on **Show in Share Sheet** in its details.
2. Add **Get Contents of URL** with `https://YOUR-ADDRESS/api/capture`.
3. Method **POST**.
4. Header `Authorization`, value `Bearer YOUR_CAPTURE_KEY`.
5. Request body **JSON**, one field: `text` = **Shortcut Input**.

### Claude

1. In Claude, open the connectors page, choose **Add**, then **Custom**, then **Web**.
2. URL: `https://YOUR-ADDRESS/mcp`.
3. Choose no sign-in.
4. Under **Request headers**, add `authorization` with the value `Bearer YOUR_CLAUDE_KEY`.

Help article:
[Use connectors to extend Claude's capabilities](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities).

## Later

```sh
# update
git pull && npm install
npx wrangler d1 migrations apply deep-work-tasks --remote -c wrangler.prod.jsonc
npm run build && npx wrangler deploy -c wrangler.prod.jsonc

# back up the database (git ignores .sql files in this folder)
npx wrangler d1 export deep-work-tasks --remote --output backup.sql -c wrangler.prod.jsonc
```

To change a key, run its `secret put` again. A new `APP_KEY` signs every device out.
