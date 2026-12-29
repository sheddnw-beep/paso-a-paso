# Paso a paso

A personal Spanish study app: spoken conversation practice, flashcards with spaced
repetition (meanings both ways, plus present, preterite and imperfect conjugations),
interactive exercises, and progress tracking.

The page is static. It calls the Anthropic API from the browser with a key you enter
in its Settings dialog, and keeps your cards and progress in a private GitHub
repository of yours.

## Setup

1. Serve this repository with GitHub Pages (Settings → Pages → deploy from the `main` branch).
2. Create a private repository for your data.
3. Create a fine-grained GitHub access token limited to that private repository, with
   "Contents: read and write".
4. Create an Anthropic API key in the Claude Console.
5. Open the Pages address on each device, press Settings, and enter the key, the
   private repository as `owner/name`, and the token.

The key and token are stored only in that browser. Never commit them.

## Files

- `index.html`: the app.
- `standalone.js`: storage, Claude API and settings for use outside Claude.

Textbook exercises are not part of this repository. If you own the book, put your own
`exercises.json` in the private data repository.
