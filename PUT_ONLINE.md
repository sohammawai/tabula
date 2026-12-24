# Play with a friend on another network, for free

There are two ways to play with a friend online, and a third that puts the whole of Tabula on a server of its own (section 3). To share all of Tabula from your own computer, see "The whole of Tabula on a link" in `README.md`. With the first two, your games, your engines and your keys can't be reached from outside.

| | From your computer | Always-on site |
|---|---|---|
| Works while | your PC is on and Tabula is running | always |
| Account needed | none | GitHub and Render; for sign-in also Google Cloud and Neon. All free |
| Address | new each time | stays the same |
| What is there | the Play page | the Tabula board and the Play page |
| Bots and analysis | Stockfish and Fairy-Stockfish on your PC, for you | Stockfish, and Tabula's own engine for variants, in each player's browser |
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

The site is made from this repository. It has two parts:

- **The Tabula board**, at the address itself: bots of every strength, your sets, boards and rooms, analysis, hints, game review, puzzles and the trainer. Stockfish runs in each visitor's own browser, so the server only hands out files, and any number of people can play bots and analyse at once.
- **The Play page**, at `/play`: the variants, Spell Chess and Minefield, games with friends by a link, and the public lobby. **Play a friend** on the board leads there.

What needs your PC isn't on the site: lc0 and Tabula's own network, the bots with a personality, *Why this move*, tournaments, commentary and voices, and everything made from your own games. `README.md` has the full list ("The board as a site").

### Put it online

1. On render.com, sign up with your GitHub account.
2. In the Render dashboard press **New**, then **Blueprint**. Connect your GitHub if it asks, and pick the `tabula` repository. If you don't see it, follow Render's GitHub link and allow that repository.
3. Render shows one free web service called tabula-play. Press **Deploy Blueprint** (the button may say **Apply**).
4. After a few minutes the service page shows your address, ending in `.onrender.com`. Open it. You can already play and send links to friends; there is no sign-in yet.

**If you put the Play page online before the board existed:** open the service on Render, then **Settings**, **Build Command**, and make sure it says

```
pip install -r requirements-play.txt && python -m engine.site
```

The second half fetches Stockfish for browsers (1.8 MB, from its releases on github.com) and checks that it is the right file. Without it the site fetches Stockfish itself each time it starts, which works too but makes the first visitor wait a little longer. Then press **Manual Deploy**, **Deploy latest commit**.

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
- take a move back in your own games, without asking. The other player sees *Host* beside your name and is told each time. Off: **Settings, Play, Take moves back as the host**
- remove somebody for 10 minutes, a day, or until you let them back. A guest who is removed is known by the browser and, for up to a day, by the internet address, so others in the same home may be kept out too
- close the lobby, or leave it only to people who are signed in

Players are told in the lobby that the owner can see who is online, watch games, and take moves back in their own games.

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

- After 15 minutes without anyone on the page the site falls asleep. The next visit wakes it, which takes about a minute. It doesn't sleep during a game with another person. A game against a bot needs no server: it goes on even while the site sleeps.
- Games being played live in the server's memory. If the site sleeps or restarts, unfinished games are gone. Finished games of signed-in players are safe in the database.
- When a change to the site reaches `main` on GitHub, Render puts it online by itself. If it doesn't, press **Manual Deploy**, **Deploy latest commit**. Either is a restart, so not during a game.

### What is kept about a player

On the board: nothing. Games, settings and progress stay in the visitor's own browser. One thing is asked elsewhere: on the analysis board, positions with 7 pieces or fewer are looked up in Lichess's endgame tables, which each visitor can turn off in **Settings, Analysis and review**.

On the Play page, for players who sign in: the name and the picture from Google, a number that Google uses for that person, their finished games, and their settings. Not the email address. For people the owner has removed: their name, and fingerprints of the account, the browser and the internet address. A player can delete their account and all that is in it in **Settings, Account**.

### Try the site on your own computer first

```
pip install -r requirements-play.txt
python play_site.py
```

The first start also fetches Stockfish for browsers (1.8 MB) into `tools/stockfish-web`. Then open http://127.0.0.1:8080. To try sign-in there too, add `http://127.0.0.1:8080/play/auth/callback` as a second redirect URI in Google and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` before you start it. Accounts are then kept in `data/play/accounts.db`.

## 3. The whole of Tabula, always on, on a free server

Section 2 puts only the Play page online. This puts everything `serve.bat` runs on a server of its own: the board, Stockfish, analysis,
puzzles, the modes and the Play page. Your computer can be off. It is meant for a small group.

Oracle Cloud has a free server that is large enough: 2 processor cores (Arm) and up to 12 GB of memory. Any other Ubuntu server with
4 GB of memory works the same way, from step B on.

What to expect: the engines have 2 cores there and not the many of your computer, so they are weaker, and people who analyse at the
same moment wait for each other. There is no lc0 on it: bots that play with lc0 use Tabula's own search. Boards set up by hand
with more than 32 pieces are analysed by the neural network, not by Stockfish.

### A. The server

1. Sign up on [signup.oraclecloud.com](https://signup.oraclecloud.com). This is the **cloud** account. An account on Oracle's website (*My Profile*) is something else and has no servers.
   - **Cloud Account Name**: you sign in with it, so write it down.
   - **Home region**: near you, and chosen with care. The free server can only be there, and it can't be changed later. In India people report finding a free server sooner in Hyderabad than in Mumbai.
   - **Card**: Visa, Mastercard or American Express, open for international payments online. Oracle holds about 1 US dollar and gives it back.
   - Later on, leave **Upgrade** alone: that holds 100 US dollars, and the free server doesn't need it. One free account per person is allowed.
2. In the Oracle Cloud Console open the menu, then **Compute**, **Instances**, and press **Create instance**. It asks in four pages.
3. *Basic information*: give it the name `tabula`.
   - **Change image**: choose **Ubuntu**, then **Canonical Ubuntu 24.04**, the ordinary one and not "Minimal".
   - **Change shape**: **Virtual machine**, **Ampere**, **VM.Standard.A1.Flex**. Set **2** OCPUs and **8** GB of memory. It must say *Always Free-eligible*.
4. *Security*: leave it as it is.
5. *Networking*: **Create new virtual cloud network**, **Create new public subnet**, and switch on **Automatically assign public IPv4 address**.
   - **Add SSH keys**: choose **Generate a key pair for me** and press **Save private key**. Oracle shows it only now. Keep the file to yourself: whoever has it has the server.
6. *Storage*: leave it as it is.
7. Look it over and press **Create**. When the instance is *Running*, copy its **Public IP address**.

If Oracle says **Out of capacity**, it has no free server left at the moment. Try another availability domain on the same page, or again later.

### B. Tabula on it

1. On your computer open PowerShell and connect. Put in the name of your key file and the address:

   ```
   ssh -i "$HOME\Downloads\ssh-key.key" ubuntu@YOUR-ADDRESS
   ```

   The first time it asks whether to go on: type `yes`.

2. On the server, one after the other:

   ```
   curl -fsSLO https://raw.githubusercontent.com/sohammawai/tabula/main/hosting/setup.sh
   sudo bash setup.sh
   ```

3. Near the end it shows a Tailscale page. Open it in your own browser and sign in with the Tailscale account you already have, or a new free one.
   If it then shows a page about **Funnel**, open that too and press **Enable**.
4. It ends with your address, `https://tabula.SOMETHING.ts.net`. Send that to anyone.

In Tailscale's admin console, under **Machines**, open the menu of `tabula` and choose **Disable key expiry**. Otherwise the server has to be signed in again after some months.

### Looking after it

Connect as in B1, then:

| Command | What it does |
|---|---|
| `sudo tabula link` | shows the address |
| `sudo tabula password` | your own password: open the address with `/share/owner` at the end |
| `sudo tabula status` | whether it runs, and its memory |
| `sudo tabula log` | what it has written lately |
| `sudo tabula update` | brings it up to date with GitHub. It restarts, so not during a game |

- It starts by itself when the server restarts, and again if it ever stops.
- Nobody needs a password to play. What visitors can and can't do is in `README.md`, "The whole of Tabula on a link".
- Nothing of yours is copied to it: no games, no API keys, no settings.
- Oracle may take back a free server that did almost nothing for 7 days: processor, network and memory all under 20 percent. This is why step A4 asks for 8 GB and not 12.
- Oracle can change what is free, and has before. Everything here can be made again on another server in the same way.
