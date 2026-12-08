// Motivation messages and break ideas (further down). Each phase has 12 messages that rotate in order;
// id: the message's translation key (motivation.<id>), given once and never reused or renumbered,
// so moving a message doesn't mix up its translations. A new message gets the next free number.
// the starting message is picked at random when the phase begins.
//   type "fact"  = a finding from research, kept hedged, no made-up numbers.
//                  Every fact has a "// source:" comment; the full references are listed below.
//   type "boost" = a concrete, optional action or a calm reframe for this stage of the session.
// Tone: informational, never controlling (no "must", no guilt, no pressure, no emoji).
// Every boost is doable in about 10 seconds, in your head or with one movement, no writing.
// The only exception is "Leave a note for next time…" in final.
// Noticing a distraction and coming back is the skill the app trains, so it's framed as a success.
//
// Sessions of 35+ minutes: general (0-10 min) -> hardest (10-20 min)
//                          -> middle (20 min - 85%) -> final (85-100%)
// Shorter sessions:        short (0-85%) -> final (85-100%)
//
// Two more groups follow how the session is going right now, not its phase (motivationGroup in
// app.js). Each Motivate me tap picks the group; "active time" leaves out breaks (time away counts).
//   rough  = "Rough patch": 3 or more distractions in the last 10 minutes of active time, or one
//            big one in the last 5 (Simple: level 4-5, Advanced: 5 min or longer). Normalise it,
//            make the next step tiny, one small reset. Never "again", never count the distractions.
//   steady = "Steady": at least 15 minutes of active time and no distraction in the last 15.
//            Calm, no hype, no "don't break the streak" pressure; a later wobble is normal.
//   Order: final (85-100%) keeps its own messages; otherwise rough, then steady, then the phase.
//   Each group keeps its own place in the rotation and starts at a random message.
//   MOTIVATION_STATES_ENABLED = false: the phases only, as before these groups existed.
//
// References (short names used in the source comments):
//   Amabile & Kramer 2011   - The Progress Principle. Harvard Business Review Press.
//   Bjork 1994              - Bjork, R. A. Memory and metamemory considerations in the training of human beings.
//                             In Metacognition: Knowing about knowing. MIT Press. ("desirable difficulties")
//   Balban et al. 2023      - Brief structured respiration practices enhance mood and reduce physiological
//                             arousal. Cell Reports Medicine 4(1).
//   Dewar et al. 2012       - Brief wakeful resting boosts new memories over the long term. Psychological Science 23(9).
//   Dunlosky et al. 2013    - Improving students' learning with effective learning techniques.
//                             Psychological Science in the Public Interest 14(1).
//   Gollwitzer & Sheeran 2006 - Implementation intentions and goal achievement: a meta-analysis.
//                             Advances in Experimental Social Psychology 38.
//   Harkin et al. 2016      - Does monitoring goal progress promote goal attainment? A meta-analysis.
//                             Psychological Bulletin 142(2).
//   Kahneman et al. 1993    - When more pain is preferred to less: adding a better end. Psychological Science 4(6).
//   Killingsworth & Gilbert 2010 - A wandering mind is an unhappy mind. Science 330(6006).
//   Kivetz, Urminsky & Zheng 2006 - The goal-gradient hypothesis resurrected. Journal of Marketing Research 43(1).
//   Kross et al. 2014       - Self-talk as a regulatory mechanism: how you do it matters.
//                             Journal of Personality and Social Psychology 106(2).
//   Leroy 2009              - Why is it so hard to do my work? The challenge of attention residue when switching
//                             between work tasks. Organizational Behavior and Human Decision Processes 109(2).
//   Masicampo & Baumeister 2011 - Consider it done! Plan making can eliminate the cognitive effects of
//                             unfulfilled goals. Journal of Personality and Social Psychology 101(4).
//   Mrazek et al. 2013      - Mindfulness training improves working memory capacity and GRE performance while
//                             reducing mind wandering. Psychological Science 24(5).
//   Roediger & Karpicke 2006 - Test-enhanced learning. Psychological Science 17(3).
//   Stothart, Mitchum & Yehnert 2015 - The attentional cost of receiving a cell phone notification.
//                             Journal of Experimental Psychology: Human Perception and Performance 41(4).
//   Ward et al. 2017        - Brain drain: the mere presence of one's own smartphone reduces available cognitive
//                             capacity. Journal of the Association for Consumer Research 2(2).
//   Böttger, Poschik & Zierer 2023 - Does the brain drain effect really exist? A meta-analysis.
//                             Behavioral Sciences 13(9). (Found an effect; some replications didn't, hence "some studies".)

const MOTIVATION_STATES_ENABLED = true;

const MOTIVATION = {
  general: [
    { id: "general-1", type: "boost", text: "Before you start: what's the one thing you want done when the timer ends? Name it in a few words." },
    { id: "general-2", type: "boost", text: "A slow start is normal. Give it a few minutes before you judge how this session is going." },
    { id: "general-3", type: "boost", text: "Put your phone where you'd have to get up to reach it. That one extra step is often enough to stop the reflex." },
    // source: Ward et al. 2017; Böttger, Poschik & Zierer 2023
    { id: "general-4", type: "fact", text: "Some studies found that just having your phone in sight can make thinking a little harder. Not all of them did. Another room is the safe bet." },
    { id: "general-5", type: "boost", text: "Make the first step tiny: open the file, write one line, read one paragraph. Starting is the hard part, not the step." },
    // source: Leroy 2009
    { id: "general-6", type: "fact", text: "When you switch tasks, part of your attention stays on the last one for a while. Researchers call it attention residue." },
    { id: "general-7", type: "boost", text: "Decide now what you'll do when an urge comes: \"When I want to check my phone, I'll take one breath and keep going.\"" },
    // source: Gollwitzer & Sheeran 2006
    { id: "general-8", type: "fact", text: "If-then plans (\"When X happens, I'll do Y\") make people clearly more likely to follow through on what they set out to do." },
    { id: "general-9", type: "boost", text: "Something unfinished on your mind? Decide when you'll deal with it, for example \"after this session\". Then it can wait." },
    // source: Masicampo & Baumeister 2011
    { id: "general-10", type: "fact", text: "Making a specific plan for an unfinished task can stop it from popping into your head while you work on something else." },
    // source: Killingsworth & Gilbert 2010
    { id: "general-11", type: "fact", text: "People's minds wander from what they're doing close to half the time. Drifting is normal. Noticing and coming back is the skill you're training." },
    { id: "general-12", type: "boost", text: "First stop: minute 10. That's the only one that matters right now." },
  ],
  hardest: [
    { id: "hardest-1", type: "boost", text: "If this part feels slow and sticky, that's common. It isn't a sign that you should stop." },
    { id: "hardest-2", type: "boost", text: "An urge to check something? Notice it and name it: \"that's an urge\". Urges tend to rise and fade when you don't act on them." },
    // source: Mrazek et al. 2013
    { id: "hardest-3", type: "fact", text: "In one study, two weeks of mindfulness training reduced mind wandering and improved test scores. Noticing and coming back is a core part of it." },
    { id: "hardest-4", type: "boost", text: "You noticed you drifted. That's the rep. Come back to the exact line you were on, not the top of the page." },
    // source: Bjork 1994
    { id: "hardest-5", type: "fact", text: "Learning that feels hard, like recalling instead of rereading, often sticks better than learning that feels easy. Effort here can be a good sign." },
    { id: "hardest-6", type: "boost", text: "Stuck? Say to yourself in one sentence exactly what you don't get. Often the next step shows up while you say it." },
    { id: "hardest-7", type: "boost", text: "Bored isn't the same as done. Keep the task, change the angle: start from a different part of it." },
    { id: "hardest-8", type: "boost", text: "Breathe in, then take a second short breath in, then breathe out slowly and fully. Twice. Then the next line." },
    // source: Balban et al. 2023
    { id: "hardest-9", type: "fact", text: "In a month-long study, five minutes a day of breathing with long exhales improved mood more than the same time spent on mindfulness meditation." },
    // source: Kross et al. 2014
    { id: "hardest-10", type: "fact", text: "In experiments, people who talked to themselves as \"you\" or by their own name, instead of \"I\", stayed calmer and did better under stress." },
    { id: "hardest-11", type: "boost", text: "Shrink the goal for the next five minutes: one problem, one paragraph, one email. Then decide again." },
    { id: "hardest-12", type: "boost", text: "You're past minute 10. The rest of this session doesn't have to feel good to be worth it." },
  ],
  middle: [
    { id: "middle-1", type: "boost", text: "You're in the long middle stretch. A steady pace works better here than a fast one." },
    // source: Stothart, Mitchum & Yehnert 2015
    { id: "middle-2", type: "fact", text: "A notification you don't even check can still pull your attention away for a moment. Silent mode is doing real work for you." },
    { id: "middle-3", type: "boost", text: "Quick check: without looking, try to recall the last part. What you can't recall is what to look at again." },
    // source: Roediger & Karpicke 2006
    { id: "middle-4", type: "fact", text: "Testing yourself beats rereading. Pulling an answer out of your memory makes it stick better than seeing it again." },
    { id: "middle-5", type: "boost", text: "Stuck on one thing for a while? Mark it, skip it and come back at the end. One problem doesn't get the whole session." },
    // source: Amabile & Kramer 2011
    { id: "middle-6", type: "fact", text: "In a diary study, people's best workdays had one thing in common most often: progress on something that mattered to them, even a small step." },
    { id: "middle-7", type: "boost", text: "Finish one small piece now. Look at the clock after that, not before." },
    { id: "middle-8", type: "boost", text: "Sip of water, sit up, shoulders down. Then straight back in." },
    // source: Dunlosky et al. 2013
    { id: "middle-9", type: "fact", text: "Asking yourself \"why is this true?\" and linking it to what you already know helps new material stick." },
    { id: "middle-10", type: "boost", text: "Notice where you are right now: which line, which step. If you drift later, you'll know exactly where to come back to." },
    // source: Harkin et al. 2016
    { id: "middle-11", type: "fact", text: "Keeping track of your progress makes reaching a goal more likely, especially when you write it down." },
    { id: "middle-12", type: "boost", text: "This is the kind of part that's easiest to put off. You're doing it anyway." },
  ],
  final: [
    { id: "final-1", type: "boost", text: "Final stretch. Pick one thing you can fully finish before the timer ends, and finish it." },
    // source: Kivetz, Urminsky & Zheng 2006
    { id: "final-2", type: "fact", text: "People tend to speed up as a goal gets close. You can use that pull right now." },
    // source: Kahneman et al. 1993
    { id: "final-3", type: "fact", text: "We tend to remember an experience by its most intense moment and by how it ended. Good last minutes shape how this session feels later." },
    { id: "final-4", type: "boost", text: "Leave a note for next time: where you stopped and what the very next step is. Getting started again will take seconds." },
    { id: "final-5", type: "boost", text: "Stop at a point where you know what comes next. That makes the next session much easier to start." },
    { id: "final-6", type: "boost", text: "Your phone can wait a few more minutes. Let the timer finish first." },
    // source: Dewar et al. 2012
    { id: "final-7", type: "fact", text: "Resting quietly for a few minutes after learning, with no new input, helped people remember more a week later." },
    { id: "final-8", type: "boost", text: "Plan your break now: a walk, a snack, a stretch. Something away from a screen." },
    { id: "final-9", type: "boost", text: "Before the timer ends, name three things you did in this session. Recalling them helps them stay." },
    { id: "final-10", type: "boost", text: "Think back to where you were when you started. What you got done since then is real progress." },
    // source: Masicampo & Baumeister 2011
    { id: "final-11", type: "boost", text: "Something still unfinished? Decide what the next step is and when you'll do it. Then you can let it go for today." },
    { id: "final-12", type: "boost", text: "Last few minutes. Finish the piece in front of you and end on something done." },
  ],
  short: [
    { id: "short-1", type: "boost", text: "Short session, so no long warm-up needed. Pick the one thing you'll get done and start." },
    // source: Leroy 2009
    { id: "short-2", type: "fact", text: "When you switch tasks, part of your attention stays on the last one for a while. In a short session, every switch costs a big slice." },
    { id: "short-3", type: "boost", text: "Phone out of reach and on silent. The session is short, so it can wait." },
    // source: Killingsworth & Gilbert 2010
    { id: "short-4", type: "fact", text: "People's minds wander close to half the time. Drifting is normal. Coming back quickly is the skill you're training." },
    { id: "short-5", type: "boost", text: "Make the task tiny: one page, one problem, one paragraph. Then the next one." },
    { id: "short-6", type: "boost", text: "An urge to check something? Name it (\"that's an urge\") and let it pass. Then back to the exact line you were on." },
    // source: Masicampo & Baumeister 2011
    { id: "short-7", type: "boost", text: "A thought keeps coming back? Tell yourself when you'll deal with it, for example \"after this session\", and carry on." },
    { id: "short-8", type: "boost", text: "No need to feel ready first. Start messy. You can fix a bad first draft, but not a blank page." },
    // source: Roediger & Karpicke 2006
    { id: "short-9", type: "fact", text: "Testing yourself beats rereading. Cover your notes for a moment and try to recall the main point." },
    // source: Stothart, Mitchum & Yehnert 2015
    { id: "short-10", type: "fact", text: "A notification you don't check can still pull your attention away. Silent mode helps more than it seems." },
    { id: "short-11", type: "boost", text: "Stuck? Say to yourself in one sentence exactly what you don't get. Often the next step shows up while you say it." },
    { id: "short-12", type: "boost", text: "Short sessions add up. A few focused minutes today do more than a perfect plan for tomorrow." },
  ],
  rough: [
    { id: "rough-1", type: "boost", text: "Focus comes and goes in waves. A bumpy stretch doesn't decide how the rest of the session goes." },
    { id: "rough-2", type: "boost", text: "Make the next step tiny: one sentence, one line, one problem. Just that." },
    // source: Killingsworth & Gilbert 2010
    { id: "rough-3", type: "fact", text: "People's minds wander from what they're doing close to half the time. A bumpy stretch is part of how attention works." },
    { id: "rough-4", type: "boost", text: "One slow breath in, a longer breath out. Then back to the exact line you were on." },
    { id: "rough-5", type: "boost", text: "Is your phone within reach? Move it somewhere you'd have to get up for." },
    // source: Stothart, Mitchum & Yehnert 2015
    { id: "rough-6", type: "fact", text: "Even a notification you don't check can pull your attention away for a moment. Turning notifications off for the session avoids it." },
    { id: "rough-7", type: "boost", text: "Set a smaller goal for the next five minutes, small enough that it feels easy." },
    { id: "rough-8", type: "boost", text: "Each time you notice and come back, you're doing exactly what this session trains." },
    // source: Mrazek et al. 2013
    { id: "rough-9", type: "fact", text: "In one study, two weeks of mindfulness training, which is largely noticing and coming back, reduced mind wandering. Every return is a rep of that." },
    { id: "rough-10", type: "boost", text: "Sit up, feet flat on the floor, shoulders down. A small reset, then the next line." },
    // source: Kross et al. 2014
    { id: "rough-11", type: "fact", text: "In experiments, people who talked to themselves as \"you\" instead of \"I\" stayed calmer under stress. Try: \"Okay, you're back. Next line.\"" },
    { id: "rough-12", type: "boost", text: "No need to make up for lost time. Start from where you are now." },
  ],
  steady: [
    { id: "steady-1", type: "boost", text: "This stretch is going smoothly. No need to change anything." },
    { id: "steady-2", type: "boost", text: "Quick check: shoulders down, jaw loose, back against the chair. Then carry on." },
    { id: "steady-3", type: "boost", text: "Have a sip of water while you're in a good rhythm." },
    { id: "steady-4", type: "boost", text: "If a wobble comes later, that's normal. This calm stretch still counts, whatever happens next." },
    // source: Amabile & Kramer 2011
    { id: "steady-5", type: "fact", text: "In a diary study, small steps forward on work that mattered were what most often made a day feel good. This is what that looks like." },
    { id: "steady-6", type: "boost", text: "Notice what's helping right now: the place, the time, the task, where your phone is. Worth knowing for next time." },
    // source: Harkin et al. 2016
    { id: "steady-7", type: "fact", text: "Keeping track of progress makes reaching a goal more likely. Take a second to notice how far you've come in this session." },
    { id: "steady-8", type: "boost", text: "Look up from your work at something far away for a few seconds. Then back to where you were." },
    // source: Roediger & Karpicke 2006
    { id: "steady-9", type: "fact", text: "While it's going well, try a quick self-test: recall the last main point without looking. Recalling makes things stick better than rereading." },
    { id: "steady-10", type: "boost", text: "Steady beats fast here. Keep the pace that's working." },
    { id: "steady-11", type: "boost", text: "Roll your shoulders back once or twice. Small movements keep a long stretch comfortable." },
    { id: "steady-12", type: "boost", text: "Focus like this comes and goes. Enjoy it while it's here, without holding on to it." },
  ],
};

// Break ideas: one short, optional idea on the break card ("Idea: …", with "Another idea"), during
// a planned break while it runs and during Stop -> Take a break. Same id rules as the motivations
// (translation key breakIdea.<id>). The first one is picked at random when the break starts, then
// they rotate in order. Each is doable in a break of 5+ minutes, without a phone.
//   type "fact" = rests on a source in the reference list above (hedged, "// source:" comment).
//   type "idea" = a plain idea.
//   short: true = fits in a minute or two; a planned break under 5 minutes shows only these.
// BREAK_IDEAS_ENABLED = false hides the line and the button.
const BREAK_IDEAS_ENABLED = true;

const BREAK_IDEAS = [
  { id: "break-1", type: "idea", short: true, text: "Stand up and stretch: arms over your head, then roll your shoulders back a few times." },
  { id: "break-2", type: "idea", short: true, text: "Get a glass of water and drink it slowly." },
  { id: "break-3", type: "idea", short: true, text: "Look out of a window at something far away for a minute or two." },
  // source: Balban et al. 2023
  { id: "break-4", type: "fact", text: "Breathe slowly for a few minutes, with each exhale longer than the inhale. In a month-long study, five minutes a day of breathing like this improved mood." },
  { id: "break-5", type: "idea", short: true, text: "Take a short walk, even just around the room or down the hall and back." },
  // source: Dewar et al. 2012
  { id: "break-6", type: "fact", text: "Sit quietly and let your mind wander, with no screen and no new input. In one study, a few minutes of quiet rest after learning helped people remember more a week later." },
  { id: "break-7", type: "idea", short: true, text: "Open a window or step outside for some fresh air." },
  { id: "break-8", type: "idea", short: true, text: "Tidy your desk for what comes next: clear away what you're done with, set out what you need." },
  { id: "break-9", type: "idea", text: "Eat something small, like a piece of fruit, away from your desk if you can." },
  { id: "break-10", type: "idea", short: true, text: "Shake out your hands and arms, then let your shoulders drop." },
  { id: "break-11", type: "idea", short: true, text: "Close your eyes and listen. How many different sounds can you hear?" },
  { id: "break-12", type: "idea", short: true, text: "Move a little: a few squats, calf raises, or marching on the spot." },
];

// The summary titles, the "not saved" notes and the storage notes are UI texts: they're in
// js/i18n/en.js (summary.*, storage.*, session.saveFirstPartFailed).

// End-of-session messages for Simple mode (it has no stats), one is picked at random.
const SIMPLE_SUMMARY_MESSAGES = {
  great: [
    "You showed up and put in the work.",
    "Every session makes the next one a little easier.",
    "Give yourself a proper break. You earned it.",
    "That's one more focus session in the bag.",
  ],
  okay: [
    "Some distractions crept in, but you kept coming back. That's the skill.",
    "Not perfect, but solid. Every time you came back counted.",
    "A few bumps along the way. Next time, try putting your phone further away.",
    "You got real work done. Aim for fewer distractions next time.",
  ],
  rough: [
    "Lots of distractions this time. That happens to everyone.",
    "Tough one. A shorter session next time might be easier to protect.",
    "Your focus got pulled away a lot today. Tomorrow is a fresh start.",
    "Hard session. Notice what kept distracting you, and plan around it next time.",
  ],
  // Ended before half the planned time: neutral, no praise and no guilt.
  early: [
    "You stopped early. That's fine if you finished what you came for.",
    "Ended before the timer. If the job's done, that counts.",
    "You called it early. Next time, pick a length that fits the task.",
    "Shorter than planned. What matters is what you got done.",
  ],
};

// ---------- translations ----------
// The English above goes to the translation system (localize in js/i18n.js); each text becomes a
// getter that gives the current language. Keys: motivation.<id>, breakIdea.<id>, and
// summary.simple.<result>.<n> for the Simple summary sentences (n from 1, in the order above; one
// is picked at random).
for (const messages of Object.values(MOTIVATION)) {
  for (const message of messages) I18N.localize(message, "text", `motivation.${message.id}`);
}
for (const idea of BREAK_IDEAS) I18N.localize(idea, "text", `breakIdea.${idea.id}`);
for (const [result, messages] of Object.entries(SIMPLE_SUMMARY_MESSAGES)) {
  messages.forEach((message, i) => I18N.localize(messages, String(i), `summary.simple.${result}.${i + 1}`));
}
