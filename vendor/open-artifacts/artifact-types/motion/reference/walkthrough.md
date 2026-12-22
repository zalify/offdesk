# Showing a task in a desktop or web app

Use this guide for a new desktop demo, walkthrough, tutorial or concept. For a screen recording
use `reference/footage.md`. For a film built with the movement sequence helper, use
`reference/moves.md`. A phone app, overlay or sizzle has its own framing. Check `reference/recreate-ui.md`
before building the screens. Preserve the person's product rules, facts and supplied material.

## Follow one task

Give one person a concrete job and let the viewer see how it gets done. For example, Mira changes
the pickup date on a delivery and the calendar already seen in the opening reflects the change.
Keep the same parcel number, customer, weekday and spelling in every view. Use fictional data
where the person supplied none. A chapter is a step with a verb for a title. Keep a continuous
action in one scene. Show something outside the app only when the job takes the user there.

1. Establish the window, then frame the portion being used. Keep whole words and the cursor in
   view. A pan can take .55 to 1.2 seconds. A close-up around twice the opening scale is often enough.
2. Move the pointer on a curve for roughly .5 to .9 seconds. Let it settle before the click.
   Type at a human pace, show keyboard shortcuts as key caps, and leave room for the response.
3. Use one soft accent ring for a second or two around the active control. Choose a non-red accent.
   Reduce contrast elsewhere by blending toward the native surface. Avoid a dark spotlight.
   Preserve the supplied screen's colors. Keep the result in view for two to three seconds.
4. Give each chapter a line of two to five words in the same place. Read those lines in order as
   a check on the story. Reserve space for captions. Under a quiet loop, use soft click, typing and
   response cues. With speech, leave room for the voice. Drop a step before rushing the task.

## Pace the clicks

For a single flow, plan 35–50 seconds and four to eight actions. In a longer story of two to four
minutes, give each flow its own chapter with a concrete result. For each action, sketch the one
region that matters, the action itself and a short caption. Split a step when the caption has to
explain two different things. End with the completed task still visible. Label a concept as such.

Wait .2 to .3 seconds over the target before pressing it. Leave the camera still for the click,
typing and the response. A menu can unfold from its button in .16 to .2 seconds. For a small
change of view, dissolve for .35 to .6 seconds and keep the part that stays in place aligned.
When moving across a large workspace, briefly return to the wider view so people can follow.

For a short callout, make `const tag = kit.chip('Pickup confirmed', {x:220, y:140, anchor:[495,265]})`
in `init` and keep its reference. In `render`, `kit.show(tag, t, 1.4, 3.3)` leaves time to read it.
Keep the label clear of the control and let the leader end at it. Try the still at phone width.

## When three or more relevant photos are supplied

Use a continuous composition. Build one shared window and give each chapter a scene whose
opening matches the previous ending, including the pointer, selection and scroll offset. A
background photo can dissolve into the next one while the application stays fixed and whole.

- In landscape, use about two thirds of the width and most of the available height above captions.
  Place the subject of the photo in the remaining width. In a square or portrait frame, put the
  subject above a nearly full-width window of roughly half the frame height. Set the line below it.
- Keep the subject in focus and faces unobstructed. Extend narrow photos with a soft field from
  their palette. Use a defocused duplicate only for an image without people. Omit photos that
  do not fit. Keep chapter text low on a quiet area, with a little shade behind it if necessary.
- Show only what the task needs. Aim for 28 px or larger at playback size and at least 40 px for
  the important result. Keep people out of comparisons involving human evolution or species.
  For that subject use objects for the steps and a single neutral team shot at the end, with
  no sorting by skin color or association with the joke.

## Check the handoff

Use `reference/look.md` to inspect the moment of contact, the reply, and both sides of each
cut. Check that the cursor reaches its real target, the line is legible in a small still and the
photograph still makes sense. A stationary window is expected in the photo sequence. A jump
in its contents, a clipped face or a dimmed result needs a fix.
