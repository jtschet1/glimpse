# Contributing to Glimpse

Thanks for helping. Glimpse is for people who find computers hard, so the
guiding rule for every change is: **the person using it should never need to
learn anything new.** One button, plain words, no jargon on screen or in what
Glimpse says.

## Reporting a problem

[Open an issue](https://github.com/jtschet1/glimpse/issues) with:

- your system (Windows, Mac with Apple silicon or Intel, or Linux and whether
  it's X11 or Wayland),
- the AI provider and model,
- what you said, what happened, and what you expected.

On Linux and Mac, starting Glimpse from a terminal shows its log, which
helps a lot. Please
remove anything private before pasting it. If the privacy check is on, the
saved request (Settings → Open folder) shows exactly what the AI received,
including a screenshot, so look it over before sharing.

## Making a change

```bash
npm install
npm run dev
npm run typecheck
```

- Keep pull requests focused on one thing, and describe how you tested it.
- Test with the mic and screen switches both on and off.
- If you change what's sent to the AI, check it with the privacy log.
- If you add a provider, add it to `src/main/providers.ts` and the README table.
- Anything Glimpse says out loud should be short and in everyday words.

By contributing, you agree that your contribution is licensed under the
project's [MIT license](LICENSE).
