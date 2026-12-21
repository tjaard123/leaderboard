# Movie tiers

A tier list for film series, with no build step: plain HTML, CSS and
JavaScript. It runs on GitHub Pages and saves the list by committing
[`tierlist.json`](tierlist.json) to this repository.

- **Add a series** by typing its name, e.g. "Star Wars". The page looks up
  posters on IMDb and shows a row to pick from; Enter takes the first. Series
  from the built-in deck come first, with a hand-picked poster.
- **Quick rate** shows about 130 well-known film series one at a time, each
  with plain buttons:

  | Button | Key | Result |
  |---|---|---|
  | a tier (S, A, B, …) | 1–9 | rated into that tier |
  | 👀 Want to watch | W | into the "want to watch" row |
  | Not interested | N | out of the deck |
  | Skip for now | Space | to the back of the deck |
  | ↺ Undo | Backspace | takes back the last answer |

  Series already on your list are left out of the deck. "Not interested" ones
  are remembered (they're saved with the list); put them back from the •••
  menu.
- **Want to watch** is the striped row at the bottom of the tier list. Drag
  posters in and out of it like any tier.
- **Drag** posters between tiers, with a mouse or on a touch screen. Click a
  poster to rename it or pick another poster; click a tier letter to rename,
  recolour, move or delete the tier.
- Every change is kept in the browser at once. **Save** commits the list to
  GitHub; **Load** fetches the latest copy.

## Run it locally

Any static file server will do:

```sh
python3 -m http.server 8000     # then open http://localhost:8000
```

## Put it on GitHub Pages

The workflow [`.github/workflows/pages.yml`](.github/workflows/pages.yml)
publishes the site whenever `main` changes.

1. In the repository on GitHub, open **Settings → Pages** and set **Source** to
   **GitHub Actions**.
2. Re-run the workflow from the **Actions** tab (or push to `main`).
3. The site appears at `https://<owner>.github.io/<repo>/`.

GitHub Pages is free for a public repository; a private one needs a paid plan.
Either way, the published site is public (unless you're on Enterprise Cloud),
so anyone with the link can see the tier list. Nobody can save without a token.

## Saving to GitHub

The page commits through the GitHub REST API, so it needs a token:

1. Create a
   [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new).
   Limit it to this one repository and give it **Contents: Read and write**.
2. On the page, open **••• → GitHub settings…** and fill in the token. On a
   `github.io` address, the owner, repository and file path are filled in for
   you.

Each save is a commit to `tierlist.json`. That commit also triggers the Pages
workflow, so the published site shows the new list a minute or so later.

If the file on GitHub changed since you last loaded or saved, for example
because you saved from another device, the page asks before overwriting it.

### About the token

The token stays in your browser and is only sent to `api.github.com`. It is
kept for the browser session, or in `localStorage` if you tick **Remember the
token on this device**. All of your Pages sites share one origin
(`<owner>.github.io`), so another of your Pages sites could read a remembered
token. That's why the token should be limited to this repository.

## Posters and IMDb

IMDb has no public API, and the simpler options (Wikipedia, iTunes) don't
give reliable posters, so the page uses the JSONP endpoint behind IMDb's own
search box ([`imdb.js`](imdb.js)), the only one a browser may call from another
site. Its script runs in a sandboxed iframe with no origin, so it can't read the
page or the token. The endpoint only takes two search words, so the page sends
the two most telling ones and ranks the results against everything you typed.

Lists store IMDb's poster URLs, not the images.

## The quick-rate deck

The deck is [`movies.json`](movies.json), built by
[`scripts/build-catalog.py`](scripts/build-catalog.py). Each series is listed
with the film whose poster represents it; the script finds that film on IMDb
and records its id and poster. To change the deck, edit the list in the script
and run it again:

```sh
python3 scripts/build-catalog.py
```

## The file format

```json
{
  "version": 1,
  "title": "Movie tiers",
  "tiers": [
    { "id": "tier-s", "label": "S", "color": "#ff3d81",
      "items": [{ "id": "k3j2h1", "text": "Star Wars", "imdb": "tt0076759",
                  "ref": "star-wars", "image": "https://m.media-amazon.com/…" }] }
  ],
  "pool": [],
  "watch": [],
  "skipped": ["the-incredibles"]
}
```

`pool` holds the items not yet ranked, `watch` the "want to watch" row, and
`skipped` the deck series marked "not interested". On an item, `image` (a URL or a `data:` URL), `imdb` and `ref`
(the deck id) are optional. **••• → Export JSON / Import JSON…** read and write
the same format.
