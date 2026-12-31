/**
 * خط وكرة (Line & Ball) — frozen physics/economy constants.
 *
 * Every value here comes from Astra's simulated reference design for the
 * NAQLA arcade remake (see KHAT-ADVISORS-ar.md). The constants were frozen
 * before visual polish, per Astra's recommendation; do not retune casually —
 * the PHY test suite pins several of them to exact trajectories.
 */

/** Logical playfield size (units). Physics never sees CSS pixels. */
export const FIELD_WIDTH = 360;
export const FIELD_HEIGHT = 640;

/** Fixed simulation rate: 120 physics ticks per second. */
export const TICKS_PER_SECOND = 120;
export const DT = 1 / TICKS_PER_SECOND;

/** Gravity in units/s². Adds exactly +10 u/s of vy per tick. */
export const GRAVITY = 1200;

/** Ball radius (visual) and effective collision radius (ball + line half). */
export const BALL_RADIUS = 10;
export const COLLISION_RADIUS = 12;
/** A line contact re-arms (can pay again) once the ball separates this far. */
export const REARM_DISTANCE = 12.5;
/** Hard speed cap in units/s. */
export const MAX_SPEED = 960;

/** Restitution of the side/top walls. Walls never pay cash. */
export const WALL_RESTITUTION = 0.9;
/** Ball spawns with its centre clamped inside these planes. */
export const WALL_LEFT = 10;
export const WALL_RIGHT = 350;
export const WALL_TOP = 10;
/** The ball exits when its centre reaches this y. */
export const EXIT_Y = 650;
/** Empty ticks between a bottom exit and the respawn (PHY-14). */
export const RESPAWN_TICKS = 48;

/** Spawn point and initial velocity of every ball. */
export const SPAWN_X = 180;
export const SPAWN_Y = 32;
export const SPAWN_VX = 60;
export const SPAWN_VY = 0;

/** Drawn segments live exactly this many ticks (10 s, PHY-13). */
export const LINE_LIFETIME_TICKS = 1200;
/** A line pays at most this many impacts, then retires (PHY-11). */
export const LINE_MAX_PAID_IMPACTS = 5;
/** A genuine impact whose outgoing normal speed is below this retires the line (PHY-09). */
export const WEAK_IMPACT_NORMAL_SPEED = 60;
/** Minimum / maximum segment length in units. */
export const LINE_MIN_LENGTH = 40;
export const LINE_MAX_LENGTH = 240;
/** A new segment must keep this much clearance from the ball centre. */
export const LINE_BALL_CLEARANCE = 16;
/** Segments whose endpoints both sit within this distance of an existing
 *  segment's endpoints (either orientation) are duplicates and rejected. */
export const LINE_DUPLICATE_TOLERANCE = 8;
/** Drawing is only accepted inside this rectangle. */
export const DRAW_AREA = { minX: 4, maxX: 356, minY: 80, maxY: 608 } as const;

/** Max collision responses resolved inside one physics tick. */
export const MAX_RESPONSES_PER_TICK = 4;
/** Adaptive CCD subdivision: no substep moves the ball further than this. */
export const MAX_SUBSTEP_TRAVEL = 5;
/** Numerical push-out applied after a contact resolution. */
export const PUSH_OUT = 0.0001;

/** Determinism: Xorshift32 seed for the reference simulation (0 becomes 1). */
export const DEFAULT_SEED = 20261231;

/** Flow-layer timings (Claude's flow spec, expressed in ticks). */
export const RELEASE_DELAY_TICKS = 30; // 250 ms from first line to a waiting ball dropping
export const REST_DISSOLVE_TICKS = 180; // 1.5 s of rest contact dissolves the supporting line
export const REST_DASH_TICKS = 120; // 1 s of rest contact: the line turns dashed first
export const STUCK_TICKS = 480; // 4 s with no paid bounce and no exit: fade and respawn
export const COUNTDOWN_MS = 1500; // resume countdown ring
export const SAVE_CHECKPOINT_TICKS = 120; // dirty checkpoint every 1 s of play
export const SAVE_RETRY_TICKS = 600; // failed save retries every 5 s
export const STATUS_REFUSAL_THROTTLE_TICKS = 1200; // same refusal text at most every 10 s
