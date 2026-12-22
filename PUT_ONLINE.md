# Play with a friend on another network, for free

There are two ways. Both put only the Play page online. The rest of Tabula, your games, your engines and your keys can't be reached from outside.

| | From your computer | Always-on site |
|---|---|---|
| Works while | your PC is on and Tabula is running | always |
| Account needed | none | GitHub and Render, both free |
| Address | new each time | stays the same |
| Bots and analysis | Stockfish and Fairy-Stockfish on your PC, for you | Tabula's own variant engine, in each player's browser |
| Set-up | one click | about 10 minutes, once |

## 1. From your computer

1. Start Tabula with `serve.bat` and open **Play, Variants and friends**.
2. Choose a variant, then **With a friend**, then **Create the game**.
3. Press **Go online**. The first time, Tabula asks to download cloudflared, Cloudflare's free tunnel program (about 60 MB, from Cloudflare's own releases on github.com).
4. Copy the link and send it to your friend. They open it in any browser, on a computer or a phone, type a name and play.

The link stops working when you close Tabula or press **Go offline**.

## 2. An always-on site

Use the small `tabula-play-site` folder, which holds only what the Play page needs (under 1 MB).

1. On github.com, make a new repository, for example `tabula-play`. Tick "Add a README file" so it isn't empty.
2. In that repository press **Add file**, then **Upload files**. Drag in everything that is inside the `tabula-play-site` folder, not the folder itself. Press **Commit changes**.
3. On render.com, sign up with your GitHub account. The free plan asks for no card.
4. In the Render dashboard press **New**, then **Blueprint**. Connect your GitHub if it asks, and pick the repository.
5. Render reads `render.yaml` and shows one free web service called tabula-play. Press **Deploy Blueprint** (the button may say **Apply**).
6. After a few minutes the service page shows your address, ending in `.onrender.com`. Open it, create a game with a friend and send them the link.

If you don't see your repository in step 4, Render needs permission to read it: follow its GitHub link and allow that repository.

### Good to know about the free plan

- After 15 minutes without anyone on the page the site falls asleep. The next visit wakes it, which takes about a minute. It doesn't sleep during a game.
- Games live in the server's memory. If the site sleeps or restarts, unfinished games are gone.
- To update the site later, upload the changed files to the same repository. Render notices and deploys them by itself.

### Try the site on your own computer first

```
pip install -r requirements.txt
python play_site.py
```

Then open http://127.0.0.1:8080. (Inside the full Tabula folder the list is called `requirements-play.txt`.)
