// Written setup and form cues for every exercise a starter plan can give someone, including the machine, cable and
// dumbbell versions comfort and injury answers swap in (FL-14). Forgeload's own wording, for beginners: how to set
// the equipment up, how to do one rep, and the most common thing to watch. Shown under "How to do it" when the
// library has no written steps. Pure data.
//
// Review status: released 2026-12-10 with the owner's approval, without a line-by-line coach review. Revisit if any cue is questioned.

export type Cues = { setup: string[]; steps: string[]; watch: string[] };

const C: Record<string, Cues> = {
  // ---------- legs ----------
  'Leg Press': {
    setup: ['Sit with your back and hips flat against the pad.', 'Feet flat on the platform, about hip-width apart, in the middle of the platform.', 'Push the platform up a little and release the safety handles; hold the side handles.'],
    steps: ['Bend your knees and lower the platform slowly toward you.', 'Stop before your lower back or hips start to lift off the pad.', 'Press through your whole foot to straighten your legs, without locking your knees hard at the top.'],
    watch: ['Knees track in line with your toes; don’t let them fall inward.', 'Put the safety handles back on before you get out.'],
  },
  'Hack Squat': {
    setup: ['Stand on the platform with your back and shoulders against the pads.', 'Feet hip- to shoulder-width apart, a little forward of your hips.', 'Stand up to take the weight and release the safety handles.'],
    steps: ['Bend your knees and hips to lower yourself slowly.', 'Go as low as you can while your back stays flat on the pad and your heels stay down.', 'Push through your whole foot to stand back up.'],
    watch: ['Knees follow the line of your toes.', 'Lock the safety handles before stepping off.'],
  },
  'Leg Extension': {
    setup: ['Sit back so your knees line up with the machine’s pivot point.', 'Set the ankle pad on the front of your lower shins, just above your feet.', 'Hold the side handles.'],
    steps: ['Straighten your knees to lift the pad until your legs are straight.', 'Pause briefly at the top.', 'Lower slowly to where you started.'],
    watch: ['Keep your hips on the seat; don’t swing the weight up.'],
  },
  'Leg Curl': {
    setup: ['Seated machine: sit back with your knees at the machine’s pivot and lock the thigh pad down on your thighs. Lying machine: lie face down with your knees just past the bench edge.', 'Ankle pad sits on the back of your lower legs, just above your heels.'],
    steps: ['Bend your knees to pull the pad toward you as far as is comfortable.', 'Pause, then let it back slowly.'],
    watch: ['Hips stay down; don’t lift them to finish the rep.'],
  },
  'Dumbbell Goblet Squat': {
    setup: ['Hold one dumbbell upright against your chest with both hands, under the top end.', 'Stand with feet about shoulder-width apart, toes turned out a little.'],
    steps: ['Sit down between your heels, keeping your chest up and the weight against your chest.', 'Go as low as you can with your heels down and back neutral.', 'Push through your whole foot to stand up.'],
    watch: ['Knees follow your toes.', 'Heels stay on the floor.'],
  },
  'Barbell Back Squat': {
    setup: ['Set the bar on the rack at about mid-chest height and the safety pins just below how low you’ll squat.', 'Step under the bar and rest it on your upper back, not your neck. Grip it just outside your shoulders.', 'Stand up to lift it off, take two or three small steps back, feet about shoulder-width.'],
    steps: ['Breathe in, brace your stomach, and sit down and back.', 'Go as low as you can with your back neutral and heels down.', 'Drive up through your whole foot, chest and hips rising together.'],
    watch: ['Knees follow your toes.', 'Start with the empty bar while you learn it, and always squat inside a rack with safeties set.'],
  },
  'Dumbbell Lunge': {
    setup: ['Hold a dumbbell in each hand at your sides.', 'Stand tall with feet hip-width apart.'],
    steps: ['Take a long step forward.', 'Lower straight down until your back knee is just above the floor.', 'Push through the front foot to step back to standing. Switch legs or finish one side first.'],
    watch: ['Front knee stays over the middle of the foot.', 'Hold onto something with one hand at first if balance is hard; use no weight until it feels steady.'],
  },
  'Romanian Deadlift': {
    setup: ['Start standing, holding the bar at your thighs with hands just outside your legs.', 'Feet hip-width apart, knees softly bent.'],
    steps: ['Push your hips back and let the bar slide down the front of your legs.', 'Keep your back flat; stop when you feel a strong stretch in the back of your legs (usually around mid-shin or knee).', 'Squeeze your glutes and bring your hips forward to stand up.'],
    watch: ['The bar stays close to your legs the whole time.', 'Don’t round your lower back to reach lower.'],
  },
  'Dumbbell Romanian Deadlift': {
    setup: ['Stand holding a dumbbell in each hand in front of your thighs.', 'Feet hip-width apart, knees softly bent.'],
    steps: ['Push your hips back and let the dumbbells slide down the front of your legs.', 'Keep your back flat; stop when you feel a strong stretch in the back of your legs.', 'Squeeze your glutes and bring your hips forward to stand up.'],
    watch: ['Dumbbells stay close to your legs.', 'Don’t round your lower back to reach lower.'],
  },
  'Machine Back Extension': {
    setup: ['Seated machine: sit with your back against the pad and feet on the footrest, belt or pad snug at your hips. Hyperextension bench: set the pad just below your hip bones, ankles locked under the rollers.'],
    steps: ['Start bent forward with your back flat.', 'Push back (or lift up) by squeezing your glutes and back until your body is straight.', 'Return slowly.'],
    watch: ['Stop at straight; don’t arch back past it.'],
  },
  'Standing Calf Raise': {
    setup: ['Machine: shoulders under the pads, balls of your feet on the edge of the step, heels hanging off.', 'Stand tall with knees straight but not locked.'],
    steps: ['Let your heels drop slowly below the step for a stretch.', 'Rise up onto your toes as high as you can.', 'Pause at the top, then lower slowly.'],
    watch: ['Full range each rep; don’t bounce at the bottom.'],
  },
  // ---------- chest ----------
  'Machine Chest Press': {
    setup: ['Set the seat so the handles are level with the middle of your chest.', 'Sit with your back and head against the pad, feet flat on the floor.'],
    steps: ['Press the handles forward until your arms are straight (not locked).', 'Bring them back slowly until you feel a stretch across your chest.'],
    watch: ['Shoulders stay down and back against the pad, not shrugged up.'],
  },
  'Cable Chest Press': {
    setup: ['Set both pulleys at about chest height and take a handle in each hand.', 'Step forward until the weights lift off the stack; stand in a split stance for balance.'],
    steps: ['Start with your hands at chest level, elbows a little below your shoulders.', 'Press both handles forward until your arms are straight in front of your chest.', 'Bring them back slowly.'],
    watch: ['Keep your body still; your arms do the work.'],
  },
  'Barbell Bench Press': {
    setup: ['Lie on the bench with your eyes under the bar, feet flat on the floor.', 'Grip the bar a little wider than your shoulders.', 'Squeeze your shoulder blades together and down. Lift the bar off the rack over your shoulders.'],
    steps: ['Lower the bar under control to your lower chest, elbows at about a 45-degree angle from your body.', 'Touch lightly, then press it back up over your shoulders.'],
    watch: ['Use a spotter or safety arms, and start with the empty bar while you learn it.', 'Feet, hips and upper back stay in contact.'],
  },
  'Incline Barbell Bench Press': {
    setup: ['Set the bench to a low incline (about 30 degrees).', 'Lie back with your eyes under the bar, feet flat, grip a little wider than your shoulders.', 'Shoulder blades together and down; lift the bar off.'],
    steps: ['Lower the bar to your upper chest under control.', 'Press it back up over your shoulders.'],
    watch: ['Use a spotter or safety arms.', 'Don’t bounce the bar off your chest.'],
  },
  'Dumbbell Bench Press': {
    setup: ['Sit on the end of the bench with the dumbbells on your thighs.', 'Lie back and bring them up over your chest as you go. Feet flat on the floor.'],
    steps: ['Lower the dumbbells slowly to the sides of your chest, elbows at about 45 degrees.', 'Press them back up until your arms are straight over your chest.'],
    watch: ['At the end, bring the dumbbells back to your thighs and sit up; don’t drop them out to the sides.'],
  },
  'Incline Dumbbell Press': {
    setup: ['Set the bench to a low incline (about 30 degrees).', 'Sit with the dumbbells on your thighs, lie back and bring them up over your chest.'],
    steps: ['Lower the dumbbells to the sides of your upper chest.', 'Press them back up over your shoulders.'],
    watch: ['Keep your shoulder blades back and down on the bench.'],
  },
  'Dumbbell Fly': {
    setup: ['Lie on a flat bench holding the dumbbells over your chest, palms facing each other.', 'Bend your elbows slightly and keep that bend.'],
    steps: ['Open your arms out to the sides in a wide arc until you feel a stretch across your chest.', 'Bring them back together over your chest along the same arc.'],
    watch: ['Use light dumbbells; stop the stretch before it feels sharp in the shoulder.'],
  },
  'Cable Fly': {
    setup: ['Set both pulleys at about shoulder height and take a handle in each hand.', 'Step forward into a split stance with arms out to the sides and a slight bend in the elbows.'],
    steps: ['Bring your hands together in front of your chest in a wide arc.', 'Return slowly until you feel a stretch across your chest.'],
    watch: ['Keep the elbow bend the same; it’s a hug, not a press.'],
  },
  // ---------- back ----------
  'Lat Pulldown': {
    setup: ['Set the thigh pad so your legs are locked in snugly.', 'Grip the bar a little wider than your shoulders and sit down with arms straight.'],
    steps: ['Lean back slightly and pull the bar down to your upper chest, leading with your elbows.', 'Squeeze your shoulder blades down and back at the bottom.', 'Let the bar up slowly until your arms are straight.'],
    watch: ['Don’t swing your body to move the weight.', 'Pull to the front, never behind your neck.'],
  },
  'Close Grip Lat Pulldown': {
    setup: ['Attach the close-grip (V) handle. Lock your legs under the thigh pad.', 'Sit with arms straight overhead holding the handle.'],
    steps: ['Pull the handle down to your upper chest, elbows close to your sides.', 'Let it back up slowly until your arms are straight.'],
    watch: ['Keep your chest up and your body still.'],
  },
  'Seated Cable Row': {
    setup: ['Sit with your feet on the footplate and knees slightly bent.', 'Hold the handle with straight arms, sitting tall.'],
    steps: ['Pull the handle to your stomach, elbows close to your body.', 'Squeeze your shoulder blades together, then let your arms straighten slowly.'],
    watch: ['Stay tall; don’t rock back and forth to move the weight.'],
  },
  'Chest-Supported Machine Row': {
    setup: ['Set the seat so the chest pad sits on your upper chest and you can just reach the handles with straight arms.'],
    steps: ['Keep your chest on the pad and pull the handles back toward your ribs.', 'Squeeze your shoulder blades together, then return slowly.'],
    watch: ['Chest stays on the pad the whole time.'],
  },
  'Single-Arm Dumbbell Row': {
    setup: ['Put one knee and the same-side hand on a flat bench, back flat and parallel to the floor.', 'Hold a dumbbell in the other hand with your arm straight down.'],
    steps: ['Pull the dumbbell up toward your hip, elbow close to your side.', 'Lower it slowly until your arm is straight. Finish the reps, then switch sides.'],
    watch: ['Don’t twist your body to lift it.'],
  },
  'Barbell Row': {
    setup: ['Hold the bar with hands just outside your knees.', 'Bend at the hips with a flat back until your chest is well forward, knees slightly bent.'],
    steps: ['Pull the bar to your lower ribs, elbows back.', 'Lower it under control until your arms are straight.'],
    watch: ['Back stays flat and your body angle stays the same; start light while you learn the position.'],
  },
  'Pull Up': {
    setup: ['Grip the bar a little wider than your shoulders, palms facing away.', 'Hang with straight arms and your feet off the floor.'],
    steps: ['Pull yourself up until your chin is over the bar, leading with your chest.', 'Lower slowly until your arms are straight again.'],
    watch: ['If you can’t do one yet, use the assisted pull-up machine or a lat pulldown instead.', 'Don’t kick or swing to get up.'],
  },
  'Face Pull': {
    setup: ['Set a cable at about head height with the rope handle.', 'Hold the rope with palms facing each other and step back until your arms are straight.'],
    steps: ['Pull the rope toward your face, splitting your hands apart and pulling your elbows out and back.', 'Pause, then return slowly.'],
    watch: ['Light weight, slow reps: this is for the backs of your shoulders.'],
  },
  // ---------- shoulders ----------
  'Machine Shoulder Press': {
    setup: ['Set the seat so the handles start at about shoulder height.', 'Sit with your back against the pad and feet flat.'],
    steps: ['Press the handles up until your arms are straight (not locked).', 'Lower slowly back to shoulder height.'],
    watch: ['Back stays against the pad; don’t arch to push.'],
  },
  'Dumbbell Shoulder Press': {
    setup: ['Sit on a bench with back support, dumbbells at shoulder height, palms facing forward.', 'Feet flat on the floor.'],
    steps: ['Press the dumbbells up until your arms are straight over your shoulders.', 'Lower slowly back to shoulder height.'],
    watch: ['Keep your lower back against the bench.'],
  },
  'Overhead Press': {
    setup: ['Set the bar in the rack at about upper-chest height.', 'Grip it just outside your shoulders, step back, feet hip-width.', 'Rest the bar on the front of your shoulders, elbows slightly in front of the bar.'],
    steps: ['Squeeze your glutes and brace your stomach.', 'Press the bar straight up, moving your head back slightly to let it pass, then bring your head through once the bar is past.', 'Lower it under control to your shoulders.'],
    watch: ['Don’t lean back to push; start with the empty bar.'],
  },
  'Lateral Raise': {
    setup: ['Stand holding light dumbbells at your sides, palms facing in.', 'Bend your elbows slightly.'],
    steps: ['Raise your arms out to the sides until your hands are about shoulder height.', 'Lower slowly.'],
    watch: ['Use light weights and no swinging; lead with your elbows, not your hands.'],
  },
  'Cable Lateral Raise': {
    setup: ['Set a cable at the lowest position with a single handle.', 'Stand side-on to the machine and hold the handle with the far hand, across the front of your body.'],
    steps: ['Raise your arm out to the side until your hand is about shoulder height.', 'Lower slowly. Finish one side, then switch.'],
    watch: ['Keep your body still and the elbow slightly bent.'],
  },
  // ---------- arms ----------
  'Dumbbell Curl': {
    setup: ['Stand holding a dumbbell in each hand at your sides, palms facing forward.'],
    steps: ['Bend your elbows to curl the dumbbells up toward your shoulders.', 'Lower slowly until your arms are straight.'],
    watch: ['Elbows stay at your sides; don’t swing your body.'],
  },
  'Hammer Curl': {
    setup: ['Stand holding a dumbbell in each hand at your sides, palms facing your body.'],
    steps: ['Curl the dumbbells up, keeping your palms facing each other.', 'Lower slowly.'],
    watch: ['Elbows stay at your sides.'],
  },
  'Barbell Curl': {
    setup: ['Stand holding the bar with an underhand grip, hands about shoulder-width apart.'],
    steps: ['Curl the bar up toward your shoulders.', 'Lower it slowly until your arms are straight.'],
    watch: ['Elbows stay at your sides; don’t lean back to lift it.'],
  },
  'Cable Curl': {
    setup: ['Set a cable at the lowest position with a straight bar or handle.', 'Stand facing the machine, arms straight, underhand grip.'],
    steps: ['Curl the handle up toward your shoulders.', 'Lower slowly.'],
    watch: ['Elbows stay at your sides.'],
  },
  'Cable Hammer Curl': {
    setup: ['Set a cable at the lowest position with the rope handle.', 'Stand facing the machine holding the rope ends, palms facing each other.'],
    steps: ['Curl the rope up toward your shoulders.', 'Lower slowly.'],
    watch: ['Elbows stay at your sides.'],
  },
  'Tricep Pushdown': {
    setup: ['Set a cable at the highest position with a bar or rope.', 'Stand close, holding the handle with elbows bent and tucked at your sides.'],
    steps: ['Push the handle down until your arms are straight.', 'Let it back up slowly until your forearms are about level with the floor.'],
    watch: ['Elbows stay pinned at your sides; only your forearms move.'],
  },
  'Skull Crusher': {
    setup: ['Lie on a flat bench holding a bar (or EZ bar) over your chest with straight arms, hands about shoulder-width.'],
    steps: ['Bend only your elbows to lower the bar toward the top of your head.', 'Straighten your arms to lift it back up.'],
    watch: ['Upper arms stay still; start light, it’s easy to overload the elbows.'],
  },
  // ---------- core ----------
  'Plank': {
    setup: ['Forearms on the floor, elbows under your shoulders.', 'Legs straight behind you, up on your toes.'],
    steps: ['Lift your hips so your body makes a straight line from head to heels.', 'Squeeze your stomach and glutes and hold for the time.'],
    watch: ['Don’t let your hips sag or lift high. Drop to your knees if you need to.'],
  },
  'Cable Crunch': {
    setup: ['Set a cable at the highest position with the rope handle.', 'Kneel facing the machine and hold the rope ends beside your head.'],
    steps: ['Crunch down by curling your spine, bringing your elbows toward your knees.', 'Return slowly.'],
    watch: ['Your hips stay still; the movement comes from your stomach.'],
  },
};

// Library names that are the same exercise for teaching purposes.
const SAME: Record<string, string> = {
  'Cable Tricep Pushdown': 'Tricep Pushdown', 'Rope Tricep Pushdown': 'Tricep Pushdown',
  'Dumbbell Lateral Raise': 'Lateral Raise', 'Seated Leg Curl': 'Leg Curl', 'Lying Leg Curl': 'Leg Curl',
  'Pull-Up': 'Pull Up', 'Pullup': 'Pull Up', 'Assisted Pull-Up': 'Pull Up', 'Barbell Overhead Press': 'Overhead Press',
  'Machine Leg Press': 'Leg Press', 'Seated Leg Press': 'Leg Press', 'Goblet Squat': 'Dumbbell Goblet Squat',
  'Bent Over Row': 'Barbell Row', 'Barbell Bent Over Row': 'Barbell Row', 'Calf Raise': 'Standing Calf Raise',
};

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const BY_NAME = new Map<string, Cues>([
  ...Object.entries(C).map(([k, v]) => [norm(k), v] as [string, Cues]),
  ...Object.entries(SAME).filter(([, to]) => C[to]).map(([k, to]) => [norm(k), C[to]] as [string, Cues]),
]);

/** Cues for an exercise by name, or null. The assisted pull-up gets the pull-up cues with its own setup. */
export function cuesFor(name: string): Cues | null {
  if (/assisted pull/i.test(name)) return {
    setup: ['Set the assistance: more weight on the stack means more help (and easier reps).', 'Kneel or stand on the pad and grip the handles a little wider than your shoulders.'],
    steps: ['Pull yourself up until your chin is over the handles, leading with your chest.', 'Lower slowly until your arms are straight.'],
    watch: ['Less assistance over time is progress.', 'Step off carefully at the end; the pad moves.'],
  };
  return BY_NAME.get(norm(name)) ?? null;
}

/** Names that starter plans can produce, for the coverage test. */
export const CUE_NAMES = Object.keys(C);
