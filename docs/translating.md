# Translating Counterfoil

You can translate the app without knowing how to program. All the words it shows are in one
file, [`messages/en.json`](../messages/en.json). The messages that come back from the server,
such as why a passkey was refused, and what an AI assistant reads, stay in English.

## Add a language

1. Find the short code of the language, such as `fr` for French, `de` for German or
   `pt-BR` for Brazilian Portuguese.
2. On the [repository's page](https://github.com/mooship/counterfoil), choose **Fork**. That makes
   your own copy, and everything below happens there. Open `messages/en.json` and choose
   **Copy raw file**. Go back to the `messages` folder, choose **Add file** →
   **Create new file**, name it after the code, for example `fr.json`, and paste.
3. Translate the words in your file. Save it with **Commit changes**, on a new branch.
4. Stay in your own copy, and choose your new branch in the list of branches above the files.
   There, open `project.inlang/settings.json`, choose the pencil, and add the code to the list
   of languages. Save it on the same branch. This is the only other line to change:

   ```json
   "locales": ["en", "fr"],
   ```

5. Open a pull request with the two files. Give it a title such as `feat: add French`: a check
   refuses a title without `feat:` or a word like it in front. Other checks tell you if a
   message is missing. They may wait until the maintainer lets them run.

The app then shows your language to anyone whose browser asks for it, and English to
everyone else.

## What the file looks like

Each line is a name, then the words. Change the words and never the name.

```json
"sign_in": "Sign in",
```

becomes

```json
"sign_in": "Se connecter",
```

- A part in braces, such as `{instance}` or `{year}`, is filled in by the app. Keep it, and
  put it where your language wants it.
- Keep the quotation marks around the words, and the comma at the end of the line. To use a
  straight quotation mark inside the words, write `\"`. Curly ones, “like these”, need
  nothing.
- Do not translate the names `Counterfoil`, `Claude` or `SETUP_TOKEN`.
- Names of buttons should say what the button does.

## Words that change with a number

Some messages have one form for one thing and another for several. They look like this:

```json
"stubs_count": [
  {
    "declarations": [
      "input count",
      "local countPlural = count: plural",
      "local shown = count: number"
    ],
    "selectors": ["countPlural"],
    "match": {
      "countPlural=one": "{shown} title",
      "countPlural=*": "{shown} titles"
    }
  }
]
```

Translate only the words to the right of each `countPlural=` line. `{shown}` is the number,
written as your language writes numbers.

Languages have different forms. The names are `zero`, `one`, `two`, `few`, `many` and
`other`, and the
[table of plural rules](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html)
says which ones yours uses. Add a line for each of them, and keep the `countPlural=*` line
last, for every other number. Polish, for example, has `one`, `few` and `many`.

## Check how it looks

You can't see your words in the app without running it, and you don't have to. If a check on your
pull request fails and you don't know why, say so there.

Words in many languages are longer than in English. The app is made to wrap them, and a test
tries this with every message made longer. If something of yours does not fit on a phone,
say so in the pull request: that is a fault in the app, not in your translation.
