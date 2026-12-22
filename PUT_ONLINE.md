# Play with a friend on another network, for free

There are two ways. Both put only the Play page online. The rest of Tabula, your games, your engines and your keys can't be reached from outside.

| | From your computer | Always-on site |
|---|---|---|
| Works while | your PC is on and Tabula is running | always |
| Account needed | none | GitHub and Render; for sign-in also Google Cloud and Neon. All free |
| Address | new each time | stays the same |
| Bots and analysis | Stockfish and Fairy-Stockfish on your PC, for you | Tabula's own variant engine, in each player's browser |
| Sign in | with a name, at your PC. Google if you set it up | with Google, for everyone, once you set it up |
| Public lobby | for whoever has your link | for everyone |
| You as the owner | always, at your PC | after step D below |
| Set-up | one click | about 10 minutes, and 15 more for sign-in, once |

## 1. From your computer

1. Start Tabula with `serve.bat` and open **Play, Variants and friends**.
2. Choose a variant, then **With a friend**, then **Create the game**.
3. Press **Go online**. The first time, Tabula asks to download cloudflared, Cloudflare's free tunnel program (about 60 MB, from Cloudflare's own releases on github.com).
4. Copy the link and send it to your friend. They open it in any browser, on a computer or a phone, type a name and play.

The link stops working when you close Tabula or press **Go offline**.

Tabula shows the link only once it works. If Cloudflare's free links are out of order, it tries three addresses and then says so: try again later, or use the always-on site below.

To keep your own games on this page, press **Sign in** at the top and type your name. There is no password and nothing to set up. Your games and settings are kept in `data/play` on your PC. You can connect a Google account later in **Settings, Account**, and your games go along. Friends who come through your link play as guests.

## 2. An always-on site

The site is made from this repository. `render.yaml` tells Render to use only the Play page's files.

### Put it online

1. On render.com, sign up with your GitHub account.
2. In the Render dashboard press **New**, then **Blueprint**. Connect your GitHub if it asks, and pick the `tabula` repository. If you don't see it, follow Render's GitHub link and allow that repository.
3. Render shows one free web service called tabula-play. Press **Deploy Blueprint** (the button may say **Apply**).
4. After a few minutes the service page shows your address, ending in `.onrender.com`. Open it. You can already play and send links to friends; there is no sign-in yet.

### Add sign-in with Google

Signing in is optional for players. Someone who signs in finds their finished games, results and settings on every device. A guest can still play and join by a link. The button appears on the site once the three values below are in place.

**A. The database, where accounts are kept.** Render's own free database is deleted after about a month, so use Neon.

1. On neon.com, sign up and create a project. Choose the Singapore region: the site runs there too.
2. Press **Connect** and copy the connection string. It begins with `postgresql://`. Treat it like a password.

**B. Google.** Use the address of your site in place of `YOUR-SITE.onrender.com`.

1. Open console.cloud.google.com, create a project, for example "Tabula Play", and open **Google Auth Platform**.
2. Under **Branding**, enter the app name and your email address. Under **Audience**, choose **External**.
3. Under **Clients**, press **Create client** and choose **Web application**. Add this under **Authorised redirect URIs**, exactly:

   ```
   https://YOUR-SITE.onrender.com/play/auth/callback
   ```

4. Create it, and copy the client ID and the client secret at once: Google shows the secret only then.
5. Under **Audience**, press **Publish app**. Tabula asks only for the name and the picture.

**C. Render.** On the tabula-play service open **Environment**, add these three, and save. Render restarts the site.

| Key | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | from B, ends in `.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | from B |
| `DATABASE_URL` | from A |

**D. Make the site yours.** On the same **Environment** page add one more, and save.

| Key | Value |
|---|---|
| `OWNER_EMAIL` | the address of your Google account. Several accounts: put commas between them |

Then open your site, sign in, go to **Settings, Account** and press **I own this site**. Google asks once whether Tabula may see your email address: it is compared with `OWNER_EMAIL`, and only a fingerprint of it is kept. From then on your usual sign-in is enough. To take the role away from an account, remove its address there.

Never put these values in a file of the repository: it is public.

### The public lobby, and what the owner can do

Under **Public lobby** a player chooses a game and presses **Post a request**. Whoever presses **Play** on it is their opponent, and the game starts for both. A player sees the open requests and how many people are online, but not who they are.

The owner has a button at the top with the number of people online. It opens a page that shows who is there and what they are doing. There you can:

- invite anyone to a game. They have a minute to accept, and they can say no or turn invitations off in **Settings, Play**
- watch a game between two people, or end it
- remove somebody for 10 minutes, a day, or until you let them back. A guest who is removed is known by the browser and, for up to a day, by the internet address, so others in the same home may be kept out too
- close the lobby, or leave it only to people who are signed in

Players are told in the lobby that the owner can see who is online and watch games.

### If sign-in doesn't work

| What you see | What to do |
|---|---|
| No **Sign in** button | One of the three values is missing. Render's **Logs** say which |
| Google says `redirect_uri_mismatch` | The address in B3 isn't exactly right: `https`, no slash at the end |
| "This Google account isn't the owner's" | `OWNER_EMAIL` isn't the address of the account you chose |
| "Signing in didn't work" | Look in **Logs** for a line with `[play] sign-in`. `invalid_client` means the secret is wrong |
| "Your account can't be reached right now" | The site can't reach the database: check `DATABASE_URL` |

With an address of your own, also set `PUBLIC_URL` to it, such as `https://play.example.com`, and add its `/play/auth/callback` in Google.

### Good to know about the free plan

- After 15 minutes without anyone on the page the site falls asleep. The next visit wakes it, which takes about a minute. It doesn't sleep during a game.
- Games being played live in the server's memory. If the site sleeps or restarts, unfinished games are gone. Finished games of signed-in players are safe in the database.
- When a change to the Play page reaches `main` on GitHub, Render puts it online by itself. That is a restart, so not during a game.

### What is kept about a player

The name and the picture from Google, a number that Google uses for that person, their finished games, and their settings. Not the email address. For people the owner has removed: their name, and fingerprints of the account, the browser and the internet address. A player can delete their account and all that is in it in **Settings, Account**.

### Try the site on your own computer first

```
pip install -r requirements-play.txt
python play_site.py
```

Then open http://127.0.0.1:8080. To try sign-in there too, add `http://127.0.0.1:8080/play/auth/callback` as a second redirect URI in Google and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` before you start it. Accounts are then kept in `data/play/accounts.db`.
