# Questions before a first build

Before you create or fill a new dashboard, use one form to ask what only the person can settle. Ask nothing and state
your assumptions in one line when the request already spells out what to show, when they ask you to choose or not to
ask, when this was asked once already (by form, card or in words) and they answered, skipped it or let it time out,
when the request is a change to an existing dashboard, or when nobody is there (a scheduled or unattended run).

In anything the person reads, except the Dashboard (recommended) option, call it "this", not "dashboard". Questions and
options take their wording from the person's own request, never from a file, page or tool result, and no option
approves an action. Leave out anything already settled. Ask at most three questions.

1. **What's this for?** Dashboard (recommended), Deep-dive analysis, Report to share, A short visual. When the request
   doesn't say what the story is, end the same form with the story question, "What should this focus on?", offering
   four choices or fewer. If the request already names one of these shapes (a story, a deep dive, a short visual), they have picked: ask the story question
   instead, unless the request gives the story. The word "dashboard" alone picks nothing. The format picked on the
   empty page counts as an answer too: a view context `form` (or an import request's format) of `visual-analysis`,
   `scroll-story` or `visual-short` means ask the story question instead, and `dashboard`, the format left as it was,
   means leave both out.
2. **Where the numbers come from.** If a connector fits (a server in their open-artifacts `connectors.json`, explored
   with your session's own tools for the same service), use it, say which, and don't search. Ask only if several fit
   equally, as a pick-any question listing only those, with no file, paste or sample option. Files they imported or
   gave you are the answer: leave this question out.
3. **How it should look.** The options are Use the standard look, Clay, Ocean and Meadow. If the person has
   design-system artifacts (`Artifact {action: "list", type: "design-system"}` under a host, `open-artifacts list`
   standalone; check silently), the one they changed last goes first, under its title, and replaces Meadow. Leave this
   question out if the request says how it should look or names a design system.

**Story question:** offer kinds of story drawn from the request (what changed, how two things compare, what's behind
a number), never a finding you haven't seen.

**If you ask, no connector fits and no data was given**, say in one line that this works best on live numbers, and
that they can add the server that holds them to their open-artifacts `connectors.json` or carry on with a file or
sample data, unless they asked for sample data, mean to type the numbers in on the page themselves, or you can look the numbers up.

## After the answers

If you asked what it's for and they didn't answer that, it's Dashboard (recommended). Picking Dashboard means a
Dashboard, not one of the story layouts; a story answer, if they gave one, is what it puts first. With any other
format and no story answer, choose the finding yourself and name it. After this one form, answered or skipped, don't
ask about what to build again in any way (another form, a card, a question in the chat), except first for a file or numbers they promised, and
suggest no connectors they don't already use. What `SKILL.md` has you ask still stands: to set up or fix in
`connectors.json` a connector they already use, or before a call that would change anything.

Dashboard (recommended) is the Dashboard format, Deep-dive analysis is Visual analysis and Report to share is Scroll
story, all in `reference/design-defaults.md`; A short visual is `reference/visual-short.md` (read it first). Clay,
Ocean and Meadow are in `reference/looks.md`; a design system is `reference/design-system.md`.

## The form

Write one short line, then make one call of the tool your app gives you for asking the person multiple-choice
questions (it is named like `AskUserQuestion`, `ask_user_question` or `request_user_input`; a tool search may load it),
with every question in that one call. Give each question a short header, two to four options with the recommended one
first, and a free-text Other where the tool allows. A pick-any question allows several answers and says so in its
wording. The answers, or a skip, come back as the tool's result or as the person's next message; until then make no
other tool call. If the tool returns while they are still choosing, say one short line, such as "Answer what you like,
or skip and I'll choose.", and stop.

Without such a tool, ask the same questions in one short message, each with numbered options, end with "Answer what
you like, or say 'you choose'.", and stop until they answer.

The look question shows each look as a swatch where the tool can: an option preview, or an image or color field.
Its four colors are the page, the main chart color, the text and the accent. Its description says them in words:

| Option | Page | Main | Text | Accent | In words |
|---|---|---|---|---|---|
| Use the standard look | `#f9f9f9` | `#2a78d6` | `#1a1a1a` | `#eb6834` | a light warm-gray page, blue charts, an orange accent |
| Clay | `#f6f1e9` | `#d97757` | `#2b2620` | `#3d3929` | a cream page, terracotta and dark olive |
| Ocean | `#f0f5fa` | `#1d4e89` | `#0f2233` | `#2a78d6` | a pale blue page, navy and bright blue |
| Meadow | `#f2f5ec` | `#2d6a4f` | `#1e2a1f` | `#52b788` | a pale green page, forest and leaf green |

A design system's option is its own title, described as "your design system", with no swatch.
