# Tier list

A small tier list app with no build step: plain HTML, CSS and JavaScript. It
runs on GitHub Pages and saves the list by committing
[`tierlist.json`](tierlist.json) to this repository.

- Drag items between tiers, with a mouse or on a touch screen.
- Click an item to rename it, give it an image, or delete it.
- Click a tier label to rename it, recolour it, move it, or delete it.
- Add items as text, an image URL, or an image file. You can also paste an
  image onto the page. Images are shrunk to 160px and stored inside the JSON.
- Every change is kept in the browser at once. **Save to GitHub** commits the
  list; **Load from GitHub** fetches the latest copy.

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
2. Merge to `main`, or run the workflow by hand from the **Actions** tab.
3. The site appears at `https://<owner>.github.io/<repo>/`.

GitHub Pages is free for a public repository; a private one needs a paid plan.
Either way, the published site is public (unless you're on Enterprise Cloud),
so anyone with the link can see the tier list. Nobody can save without a token.

## Saving to GitHub

The page commits through the GitHub REST API, so it needs a token:

1. Create a
   [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new).
   Limit it to this one repository and give it **Contents: Read and write**.
2. On the page, open **More → GitHub settings…** and fill in the owner,
   repository, branch (leave empty for the default branch), file path
   (`tierlist.json`) and token. On a `github.io` address, the owner
   and repository are filled in for you.

Each save is a commit to that file. That commit also triggers the Pages
workflow, so the published site shows the new list a minute or so later.

If the file on GitHub changed since you last loaded or saved, for example
because you saved from another device, the page asks before overwriting it.

### About the token

The token stays in your browser and is only sent to `api.github.com`. It is
kept for the browser session, or in `localStorage` if you tick **Remember the
token on this device**. All of your Pages sites share one origin
(`<owner>.github.io`), so another of your Pages sites could read a remembered
token. That's why the token should be limited to this repository.

## The file format

```json
{
  "version": 1,
  "title": "Programming languages",
  "tiers": [
    { "id": "tier-s", "label": "S", "color": "#ff7f7f",
      "items": [{ "id": "haskell", "text": "Haskell" }] }
  ],
  "pool": [{ "id": "elm", "text": "Elm", "image": "https://…" }]
}
```

`pool` holds the items not yet ranked. `image` is optional and may be a URL or
a `data:` URL. **More → Export JSON / Import JSON…** read and write the same
format.
