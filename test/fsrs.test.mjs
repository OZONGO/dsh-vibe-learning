import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FSRS_DEFAULT_OPTIONS,
  applyFsrsRating,
  cardFromReviewItem,
  newReviewCard,
  scheduleReview,
} from '../src/shared/fsrs.js'

// Golden fixtures captured from ts-fsrs v5.4.0 (FSRS-6.0), invoked exactly as DVL does:
//   fsrs(generatorParameters({ request_retention, maximum_interval, enable_fuzz, enable_short_term,
//                              learning_steps, relearning_steps })).next(card, new Date(now), rating).card
// A 36,000-step randomized differential run across 8 option sets matched all 10 card fields with ===.
const TS_FSRS_GOLDEN = [
  {
    "config": "default fuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700000000000,
      "stability": 0,
      "difficulty": 0,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 0,
      "lapses": 0,
      "learning_steps": 0,
      "state": 0,
      "last_review": null
    },
    "now": 1708581468287,
    "rating": "good",
    "expected": {
      "due": 1708585068287,
      "stability": 2.3065,
      "difficulty": 2.11810397,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 1,
      "state": 1,
      "last_review": 1708581468287
    }
  },
  {
    "config": "default fuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1708585068287,
      "stability": 2.3065,
      "difficulty": 2.11810397,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 1,
      "state": 1,
      "last_review": 1708581468287
    },
    "now": 1708766095333,
    "rating": "hard",
    "expected": {
      "due": 1708768795333,
      "stability": 7.51332013,
      "difficulty": 4.75285849,
      "elapsed_days": 2,
      "scheduled_days": 0,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 1,
      "state": 1,
      "last_review": 1708766095333
    }
  },
  {
    "config": "default fuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1708768795333,
      "stability": 7.51332013,
      "difficulty": 4.75285849,
      "elapsed_days": 2,
      "scheduled_days": 0,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 1,
      "state": 1,
      "last_review": 1708766095333
    },
    "now": 1708768486040,
    "rating": "easy",
    "expected": {
      "due": 1709978086040,
      "stability": 11.89307247,
      "difficulty": 2.98473668,
      "elapsed_days": 0,
      "scheduled_days": 14,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1708768486040
    }
  },
  {
    "config": "default fuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1709978086040,
      "stability": 11.89307247,
      "difficulty": 2.98473668,
      "elapsed_days": 0,
      "scheduled_days": 14,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1708768486040
    },
    "now": 1708879352316,
    "rating": "again",
    "expected": {
      "due": 1708881152316,
      "stability": 1.35640186,
      "difficulty": 7.67935902,
      "elapsed_days": 1,
      "scheduled_days": 0,
      "reps": 4,
      "lapses": 1,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1708879352316
    }
  },
  {
    "config": "default fuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1714094548100,
      "stability": 1.19076344,
      "difficulty": 9.51658522,
      "elapsed_days": 1,
      "scheduled_days": 0,
      "reps": 9,
      "lapses": 3,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1714092748100
    },
    "now": 1714092748100,
    "rating": "easy",
    "expected": {
      "due": 1714265548100,
      "stability": 2.12778668,
      "difficulty": 9.34027889,
      "elapsed_days": 0,
      "scheduled_days": 2,
      "reps": 10,
      "lapses": 3,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1714092748100
    }
  },
  {
    "config": "default fuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1754958062895,
      "stability": 1.36586719,
      "difficulty": 9.94154918,
      "elapsed_days": 1,
      "scheduled_days": 2,
      "reps": 37,
      "lapses": 9,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1754785262895
    },
    "now": 1754804770607,
    "rating": "hard",
    "expected": {
      "due": 1754891170607,
      "stability": 1.36586719,
      "difficulty": 9.94642599,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 38,
      "lapses": 9,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1754804770607
    }
  },
  {
    "config": "default fuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1829706786433,
      "stability": 7.85613985,
      "difficulty": 9.92879766,
      "elapsed_days": 21,
      "scheduled_days": 7,
      "reps": 101,
      "lapses": 21,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1829101986433
    },
    "now": 1829107051302,
    "rating": "again",
    "expected": {
      "due": 1829108851302,
      "stability": 2.43546606,
      "difficulty": 9.96182465,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 102,
      "lapses": 22,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1829107051302
    }
  },
  {
    "config": "default nofuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": false,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700000000000,
      "stability": 0,
      "difficulty": 0,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 0,
      "lapses": 0,
      "learning_steps": 0,
      "state": 0,
      "last_review": null
    },
    "now": 1706739690082,
    "rating": "again",
    "expected": {
      "due": 1706741490082,
      "stability": 0.212,
      "difficulty": 6.4133,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 1,
      "last_review": 1706739690082
    }
  },
  {
    "config": "default nofuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": false,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1706741490082,
      "stability": 0.212,
      "difficulty": 6.4133,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 1,
      "last_review": 1706739690082
    },
    "now": 1706758898208,
    "rating": "hard",
    "expected": {
      "due": 1706761598208,
      "stability": 1.21921728,
      "difficulty": 7.60420977,
      "elapsed_days": 1,
      "scheduled_days": 0,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 0,
      "state": 1,
      "last_review": 1706758898208
    }
  },
  {
    "config": "default nofuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": false,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1706761598208,
      "stability": 1.21921728,
      "difficulty": 7.60420977,
      "elapsed_days": 1,
      "scheduled_days": 0,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 0,
      "state": 1,
      "last_review": 1706758898208
    },
    "now": 1706777652348,
    "rating": "easy",
    "expected": {
      "due": 1706950452348,
      "stability": 2.17524852,
      "difficulty": 6.78887669,
      "elapsed_days": 0,
      "scheduled_days": 2,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1706777652348
    }
  },
  {
    "config": "default nofuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": false,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1706950452348,
      "stability": 2.17524852,
      "difficulty": 6.78887669,
      "elapsed_days": 0,
      "scheduled_days": 2,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1706777652348
    },
    "now": 1706846321801,
    "rating": "easy",
    "expected": {
      "due": 1707451121801,
      "stability": 6.62292985,
      "difficulty": 5.70109729,
      "elapsed_days": 1,
      "scheduled_days": 7,
      "reps": 4,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1706846321801
    }
  },
  {
    "config": "default nofuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": false,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1711111362500,
      "stability": 7.61562793,
      "difficulty": 9.41937624,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 9,
      "lapses": 2,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1711109562500
    },
    "now": 1718746547258,
    "rating": "easy",
    "expected": {
      "due": 1722029747258,
      "stability": 38.06175625,
      "difficulty": 9.21058721,
      "elapsed_days": 88,
      "scheduled_days": 38,
      "reps": 10,
      "lapses": 2,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1718746547258
    }
  },
  {
    "config": "default nofuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": false,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1728077049948,
      "stability": 0.48545188,
      "difficulty": 9.95783899,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 37,
      "lapses": 8,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1728074349948
    },
    "now": 1728074349948,
    "rating": "hard",
    "expected": {
      "due": 1728077049948,
      "stability": 0.48545188,
      "difficulty": 9.95723993,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 38,
      "lapses": 8,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1728074349948
    }
  },
  {
    "config": "default nofuzz",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": false,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1831392279987,
      "stability": 1.15121078,
      "difficulty": 9.96167336,
      "elapsed_days": 29,
      "scheduled_days": 0,
      "reps": 101,
      "lapses": 22,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1831390479987
    },
    "now": 1831390479987,
    "rating": "hard",
    "expected": {
      "due": 1831393179987,
      "stability": 1.15121078,
      "difficulty": 9.95978536,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 102,
      "lapses": 22,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1831390479987
    }
  },
  {
    "config": "default max36500",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 36500,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700000000000,
      "stability": 0,
      "difficulty": 0,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 0,
      "lapses": 0,
      "learning_steps": 0,
      "state": 0,
      "last_review": null
    },
    "now": 1700014328927,
    "rating": "hard",
    "expected": {
      "due": 1700017028927,
      "stability": 1.2931,
      "difficulty": 5.11217071,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 1,
      "last_review": 1700014328927
    }
  },
  {
    "config": "default max36500",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 36500,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700017028927,
      "stability": 1.2931,
      "difficulty": 5.11217071,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 1,
      "last_review": 1700014328927
    },
    "now": 1700020385709,
    "rating": "good",
    "expected": {
      "due": 1700023985709,
      "stability": 1.33589976,
      "difficulty": 5.10228691,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 1,
      "state": 1,
      "last_review": 1700020385709
    }
  },
  {
    "config": "default max36500",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 36500,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700023985709,
      "stability": 1.33589976,
      "difficulty": 5.10228691,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 1,
      "state": 1,
      "last_review": 1700020385709
    },
    "now": 1700127289658,
    "rating": "easy",
    "expected": {
      "due": 1700904889658,
      "stability": 7.45344042,
      "difficulty": 3.4509278,
      "elapsed_days": 1,
      "scheduled_days": 9,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700127289658
    }
  },
  {
    "config": "default max36500",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 36500,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700904889658,
      "stability": 7.45344042,
      "difficulty": 3.4509278,
      "elapsed_days": 1,
      "scheduled_days": 9,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700127289658
    },
    "now": 1700127289658,
    "rating": "easy",
    "expected": {
      "due": 1701336889658,
      "stability": 11.80450059,
      "difficulty": 1.24776142,
      "elapsed_days": 0,
      "scheduled_days": 14,
      "reps": 4,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700127289658
    }
  },
  {
    "config": "default max36500",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 36500,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1718067813834,
      "stability": 1.35651307,
      "difficulty": 9.3501907,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 9,
      "lapses": 1,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1718066013834
    },
    "now": 1726437967687,
    "rating": "again",
    "expected": {
      "due": 1726439767687,
      "stability": 0.72236412,
      "difficulty": 9.77164047,
      "elapsed_days": 96,
      "scheduled_days": 0,
      "reps": 10,
      "lapses": 1,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1726437967687
    }
  },
  {
    "config": "default max36500",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 36500,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1783524472544,
      "stability": 1.79432785,
      "difficulty": 9.94486373,
      "elapsed_days": 0,
      "scheduled_days": 2,
      "reps": 37,
      "lapses": 8,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1783351672544
    },
    "now": 1783351672544,
    "rating": "good",
    "expected": {
      "due": 1783610872544,
      "stability": 1.81418768,
      "difficulty": 9.93014724,
      "elapsed_days": 0,
      "scheduled_days": 3,
      "reps": 38,
      "lapses": 8,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1783351672544
    }
  },
  {
    "config": "default max36500",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 36500,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1868863877340,
      "stability": 0.03920933,
      "difficulty": 9.97735828,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 101,
      "lapses": 21,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1868862077340
    },
    "now": 1868862753444,
    "rating": "easy",
    "expected": {
      "due": 1868949153444,
      "stability": 0.08770741,
      "difficulty": 9.95502084,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 102,
      "lapses": 21,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1868862753444
    }
  },
  {
    "config": "multi steps 1m/10m/1d",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "1m",
        "10m",
        "1d"
      ],
      "relearningSteps": [
        "10m"
      ]
    },
    "input": {
      "due": 1700000000000,
      "stability": 0,
      "difficulty": 0,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 0,
      "lapses": 0,
      "learning_steps": 0,
      "state": 0,
      "last_review": null
    },
    "now": 1700014594848,
    "rating": "good",
    "expected": {
      "due": 1700015194848,
      "stability": 2.3065,
      "difficulty": 2.11810397,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 1,
      "state": 1,
      "last_review": 1700014594848
    }
  },
  {
    "config": "multi steps 1m/10m/1d",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "1m",
        "10m",
        "1d"
      ],
      "relearningSteps": [
        "10m"
      ]
    },
    "input": {
      "due": 1700015194848,
      "stability": 2.3065,
      "difficulty": 2.11810397,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 1,
      "state": 1,
      "last_review": 1700014594848
    },
    "now": 1708421995778,
    "rating": "easy",
    "expected": {
      "due": 1716370795778,
      "stability": 92.98386388,
      "difficulty": 1,
      "elapsed_days": 97,
      "scheduled_days": 92,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1708421995778
    }
  },
  {
    "config": "multi steps 1m/10m/1d",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "1m",
        "10m",
        "1d"
      ],
      "relearningSteps": [
        "10m"
      ]
    },
    "input": {
      "due": 1716370795778,
      "stability": 92.98386388,
      "difficulty": 1,
      "elapsed_days": 97,
      "scheduled_days": 92,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1708421995778
    },
    "now": 1711747006508,
    "rating": "easy",
    "expected": {
      "due": 1737667006508,
      "stability": 311.83880968,
      "difficulty": 1,
      "elapsed_days": 38,
      "scheduled_days": 300,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1711747006508
    }
  },
  {
    "config": "multi steps 1m/10m/1d",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "1m",
        "10m",
        "1d"
      ],
      "relearningSteps": [
        "10m"
      ]
    },
    "input": {
      "due": 1737667006508,
      "stability": 311.83880968,
      "difficulty": 1,
      "elapsed_days": 38,
      "scheduled_days": 300,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1711747006508
    },
    "now": 1711833684465,
    "rating": "good",
    "expected": {
      "due": 1740086484465,
      "stability": 314.83984347,
      "difficulty": 1,
      "elapsed_days": 1,
      "scheduled_days": 327,
      "reps": 4,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1711833684465
    }
  },
  {
    "config": "multi steps 1m/10m/1d",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "1m",
        "10m",
        "1d"
      ],
      "relearningSteps": [
        "10m"
      ]
    },
    "input": {
      "due": 1713100412427,
      "stability": 13.37353397,
      "difficulty": 4.63828917,
      "elapsed_days": 0,
      "scheduled_days": 14,
      "reps": 9,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1711890812427
    },
    "now": 1711890812427,
    "rating": "good",
    "expected": {
      "due": 1713273212427,
      "stability": 13.37353397,
      "difficulty": 4.62887925,
      "elapsed_days": 0,
      "scheduled_days": 16,
      "reps": 10,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1711890812427
    }
  },
  {
    "config": "multi steps 1m/10m/1d",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "1m",
        "10m",
        "1d"
      ],
      "relearningSteps": [
        "10m"
      ]
    },
    "input": {
      "due": 1750490101194,
      "stability": 0.2705252,
      "difficulty": 9.97249392,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 37,
      "lapses": 5,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1750489501194
    },
    "now": 1750489501194,
    "rating": "hard",
    "expected": {
      "due": 1750490401194,
      "stability": 0.2705252,
      "difficulty": 9.96696855,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 38,
      "lapses": 5,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1750489501194
    }
  },
  {
    "config": "multi steps 1m/10m/1d",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "1m",
        "10m",
        "1d"
      ],
      "relearningSteps": [
        "10m"
      ]
    },
    "input": {
      "due": 1820710467476,
      "stability": 18.74859561,
      "difficulty": 9.9118613,
      "elapsed_days": 1,
      "scheduled_days": 20,
      "reps": 101,
      "lapses": 13,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1818982467476
    },
    "now": 1819092751683,
    "rating": "easy",
    "expected": {
      "due": 1820820751683,
      "stability": 19.70165346,
      "difficulty": 9.86763783,
      "elapsed_days": 1,
      "scheduled_days": 20,
      "reps": 102,
      "lapses": 13,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1819092751683
    }
  },
  {
    "config": "multi steps 15m/45m/2h",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "15m",
        "45m",
        "2h"
      ],
      "relearningSteps": [
        "5m",
        "20m"
      ]
    },
    "input": {
      "due": 1700000000000,
      "stability": 0,
      "difficulty": 0,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 0,
      "lapses": 0,
      "learning_steps": 0,
      "state": 0,
      "last_review": null
    },
    "now": 1700000000000,
    "rating": "easy",
    "expected": {
      "due": 1700604800000,
      "stability": 8.2956,
      "difficulty": 1,
      "elapsed_days": 0,
      "scheduled_days": 7,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700000000000
    }
  },
  {
    "config": "multi steps 15m/45m/2h",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "15m",
        "45m",
        "2h"
      ],
      "relearningSteps": [
        "5m",
        "20m"
      ]
    },
    "input": {
      "due": 1700604800000,
      "stability": 8.2956,
      "difficulty": 1,
      "elapsed_days": 0,
      "scheduled_days": 7,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700000000000
    },
    "now": 1709981280361,
    "rating": "good",
    "expected": {
      "due": 1721299680361,
      "stability": 125.8974088,
      "difficulty": 1,
      "elapsed_days": 116,
      "scheduled_days": 131,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1709981280361
    }
  },
  {
    "config": "multi steps 15m/45m/2h",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "15m",
        "45m",
        "2h"
      ],
      "relearningSteps": [
        "5m",
        "20m"
      ]
    },
    "input": {
      "due": 1721299680361,
      "stability": 125.8974088,
      "difficulty": 1,
      "elapsed_days": 116,
      "scheduled_days": 131,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1709981280361
    },
    "now": 1717472664562,
    "rating": "easy",
    "expected": {
      "due": 1747367064562,
      "stability": 557.0100918,
      "difficulty": 1,
      "elapsed_days": 87,
      "scheduled_days": 346,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1717472664562
    }
  },
  {
    "config": "multi steps 15m/45m/2h",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "15m",
        "45m",
        "2h"
      ],
      "relearningSteps": [
        "5m",
        "20m"
      ]
    },
    "input": {
      "due": 1747367064562,
      "stability": 557.0100918,
      "difficulty": 1,
      "elapsed_days": 87,
      "scheduled_days": 346,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1717472664562
    },
    "now": 1717526110442,
    "rating": "easy",
    "expected": {
      "due": 1748630110442,
      "stability": 557.0100918,
      "difficulty": 1,
      "elapsed_days": 0,
      "scheduled_days": 360,
      "reps": 4,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1717526110442
    }
  },
  {
    "config": "multi steps 15m/45m/2h",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "15m",
        "45m",
        "2h"
      ],
      "relearningSteps": [
        "5m",
        "20m"
      ]
    },
    "input": {
      "due": 1757197463627,
      "stability": 867.24768667,
      "difficulty": 6.0091915,
      "elapsed_days": 0,
      "scheduled_days": 357,
      "reps": 9,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1726352663627
    },
    "now": 1726462584204,
    "rating": "easy",
    "expected": {
      "due": 1756529784204,
      "stability": 871.98107622,
      "difficulty": 4.66087764,
      "elapsed_days": 2,
      "scheduled_days": 348,
      "reps": 10,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1726462584204
    }
  },
  {
    "config": "multi steps 15m/45m/2h",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "15m",
        "45m",
        "2h"
      ],
      "relearningSteps": [
        "5m",
        "20m"
      ]
    },
    "input": {
      "due": 1784692931002,
      "stability": 20.95818015,
      "difficulty": 9.90210002,
      "elapsed_days": 0,
      "scheduled_days": 21,
      "reps": 37,
      "lapses": 4,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1782878531002
    },
    "now": 1782878531002,
    "rating": "good",
    "expected": {
      "due": 1784692931002,
      "stability": 20.95818015,
      "difficulty": 9.88742629,
      "elapsed_days": 0,
      "scheduled_days": 21,
      "reps": 38,
      "lapses": 4,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1782878531002
    }
  },
  {
    "config": "multi steps 15m/45m/2h",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "15m",
        "45m",
        "2h"
      ],
      "relearningSteps": [
        "5m",
        "20m"
      ]
    },
    "input": {
      "due": 1840477326328,
      "stability": 0.56464834,
      "difficulty": 9.94599881,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 101,
      "lapses": 14,
      "learning_steps": 1,
      "state": 3,
      "last_review": 1840476126328
    },
    "now": 1840476126328,
    "rating": "hard",
    "expected": {
      "due": 1840476906328,
      "stability": 0.56464834,
      "difficulty": 9.94937986,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 102,
      "lapses": 14,
      "learning_steps": 1,
      "state": 3,
      "last_review": 1840476126328
    }
  },
  {
    "config": "single step",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "20m"
      ],
      "relearningSteps": [
        "20m"
      ]
    },
    "input": {
      "due": 1700000000000,
      "stability": 0,
      "difficulty": 0,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 0,
      "lapses": 0,
      "learning_steps": 0,
      "state": 0,
      "last_review": null
    },
    "now": 1700000000000,
    "rating": "easy",
    "expected": {
      "due": 1700604800000,
      "stability": 8.2956,
      "difficulty": 1,
      "elapsed_days": 0,
      "scheduled_days": 7,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700000000000
    }
  },
  {
    "config": "single step",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "20m"
      ],
      "relearningSteps": [
        "20m"
      ]
    },
    "input": {
      "due": 1700604800000,
      "stability": 8.2956,
      "difficulty": 1,
      "elapsed_days": 0,
      "scheduled_days": 7,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700000000000
    },
    "now": 1700060452564,
    "rating": "again",
    "expected": {
      "due": 1700061652564,
      "stability": 1.21617837,
      "difficulty": 7.02698957,
      "elapsed_days": 1,
      "scheduled_days": 0,
      "reps": 2,
      "lapses": 1,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1700060452564
    }
  },
  {
    "config": "single step",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "20m"
      ],
      "relearningSteps": [
        "20m"
      ]
    },
    "input": {
      "due": 1700061652564,
      "stability": 1.21617837,
      "difficulty": 7.02698957,
      "elapsed_days": 1,
      "scheduled_days": 0,
      "reps": 2,
      "lapses": 1,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1700060452564
    },
    "now": 1700094940191,
    "rating": "good",
    "expected": {
      "due": 1700440540191,
      "stability": 3.4001638,
      "difficulty": 7.01519095,
      "elapsed_days": 1,
      "scheduled_days": 4,
      "reps": 3,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700094940191
    }
  },
  {
    "config": "single step",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "20m"
      ],
      "relearningSteps": [
        "20m"
      ]
    },
    "input": {
      "due": 1700440540191,
      "stability": 3.4001638,
      "difficulty": 7.01519095,
      "elapsed_days": 1,
      "scheduled_days": 4,
      "reps": 3,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700094940191
    },
    "now": 1700116036846,
    "rating": "again",
    "expected": {
      "due": 1700117236846,
      "stability": 1.11379379,
      "difficulty": 9.00414193,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 4,
      "lapses": 2,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1700116036846
    }
  },
  {
    "config": "single step",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "20m"
      ],
      "relearningSteps": [
        "20m"
      ]
    },
    "input": {
      "due": 1700421164794,
      "stability": 0.032643,
      "difficulty": 9.96179169,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 9,
      "lapses": 3,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1700419964794
    },
    "now": 1700419964794,
    "rating": "again",
    "expected": {
      "due": 1700421164794,
      "stability": 0.01451645,
      "difficulty": 9.97266956,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 10,
      "lapses": 3,
      "learning_steps": 0,
      "state": 3,
      "last_review": 1700419964794
    }
  },
  {
    "config": "single step",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "20m"
      ],
      "relearningSteps": [
        "20m"
      ]
    },
    "input": {
      "due": 1717694761145,
      "stability": 10.90502858,
      "difficulty": 9.88959393,
      "elapsed_days": 24,
      "scheduled_days": 11,
      "reps": 37,
      "lapses": 9,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1716744361145
    },
    "now": 1716744810757,
    "rating": "good",
    "expected": {
      "due": 1717695210757,
      "stability": 10.90502858,
      "difficulty": 9.87493271,
      "elapsed_days": 0,
      "scheduled_days": 11,
      "reps": 38,
      "lapses": 9,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1716744810757
    }
  },
  {
    "config": "single step",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [
        "20m"
      ],
      "relearningSteps": [
        "20m"
      ]
    },
    "input": {
      "due": 1799252233796,
      "stability": 43.50559927,
      "difficulty": 9.89649943,
      "elapsed_days": 72,
      "scheduled_days": 44,
      "reps": 101,
      "lapses": 23,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1795450633796
    },
    "now": 1795570913281,
    "rating": "good",
    "expected": {
      "due": 1799458913281,
      "stability": 44.40586994,
      "difficulty": 9.8818313,
      "elapsed_days": 2,
      "scheduled_days": 45,
      "reps": 102,
      "lapses": 23,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1795570913281
    }
  },
  {
    "config": "empty steps",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [],
      "relearningSteps": []
    },
    "input": {
      "due": 1700000000000,
      "stability": 0,
      "difficulty": 0,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 0,
      "lapses": 0,
      "learning_steps": 0,
      "state": 0,
      "last_review": null
    },
    "now": 1700012715595,
    "rating": "hard",
    "expected": {
      "due": 1700099115595,
      "stability": 1.2931,
      "difficulty": 5.11217071,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700012715595
    }
  },
  {
    "config": "empty steps",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [],
      "relearningSteps": []
    },
    "input": {
      "due": 1700099115595,
      "stability": 1.2931,
      "difficulty": 5.11217071,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700012715595
    },
    "now": 1700015801679,
    "rating": "easy",
    "expected": {
      "due": 1700275001679,
      "stability": 2.29815136,
      "difficulty": 3.4641143,
      "elapsed_days": 0,
      "scheduled_days": 3,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700015801679
    }
  },
  {
    "config": "empty steps",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [],
      "relearningSteps": []
    },
    "input": {
      "due": 1700275001679,
      "stability": 2.29815136,
      "difficulty": 3.4641143,
      "elapsed_days": 0,
      "scheduled_days": 3,
      "reps": 2,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700015801679
    },
    "now": 1700015801679,
    "rating": "hard",
    "expected": {
      "due": 1700188601679,
      "stability": 2.29815136,
      "difficulty": 5.64640287,
      "elapsed_days": 0,
      "scheduled_days": 2,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700015801679
    }
  },
  {
    "config": "empty steps",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [],
      "relearningSteps": []
    },
    "input": {
      "due": 1700188601679,
      "stability": 2.29815136,
      "difficulty": 5.64640287,
      "elapsed_days": 0,
      "scheduled_days": 2,
      "reps": 3,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700015801679
    },
    "now": 1700015801679,
    "rating": "easy",
    "expected": {
      "due": 1700361401679,
      "stability": 3.93270912,
      "difficulty": 4.17686196,
      "elapsed_days": 0,
      "scheduled_days": 4,
      "reps": 4,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700015801679
    }
  },
  {
    "config": "empty steps",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [],
      "relearningSteps": []
    },
    "input": {
      "due": 1706037350487,
      "stability": 0.69698342,
      "difficulty": 9.00802006,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 9,
      "lapses": 2,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1705950950487
    },
    "now": 1705969885165,
    "rating": "easy",
    "expected": {
      "due": 1706315485165,
      "stability": 2.601645,
      "difficulty": 8.66177496,
      "elapsed_days": 1,
      "scheduled_days": 4,
      "reps": 10,
      "lapses": 2,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1705969885165
    }
  },
  {
    "config": "empty steps",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [],
      "relearningSteps": []
    },
    "input": {
      "due": 1724945437926,
      "stability": 0.05772179,
      "difficulty": 9.97431478,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 37,
      "lapses": 13,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1724859037926
    },
    "now": 1724859037926,
    "rating": "good",
    "expected": {
      "due": 1725031837926,
      "stability": 0.07316962,
      "difficulty": 9.95956883,
      "elapsed_days": 0,
      "scheduled_days": 2,
      "reps": 38,
      "lapses": 13,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1724859037926
    }
  },
  {
    "config": "empty steps",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": true,
      "learningSteps": [],
      "relearningSteps": []
    },
    "input": {
      "due": 1794466960699,
      "stability": 6.15406569,
      "difficulty": 9.92209855,
      "elapsed_days": 0,
      "scheduled_days": 6,
      "reps": 101,
      "lapses": 27,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1793948560699
    },
    "now": 1793956606794,
    "rating": "again",
    "expected": {
      "due": 1794129406794,
      "stability": 1.93871022,
      "difficulty": 9.95962269,
      "elapsed_days": 0,
      "scheduled_days": 2,
      "reps": 102,
      "lapses": 28,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1793956606794
    }
  },
  {
    "config": "long-term (no short term)",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": false,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700000000000,
      "stability": 0,
      "difficulty": 0,
      "elapsed_days": 0,
      "scheduled_days": 0,
      "reps": 0,
      "lapses": 0,
      "learning_steps": 0,
      "state": 0,
      "last_review": null
    },
    "now": 1700133560143,
    "rating": "good",
    "expected": {
      "due": 1700392760143,
      "stability": 2.3065,
      "difficulty": 2.11810397,
      "elapsed_days": 0,
      "scheduled_days": 3,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700133560143
    }
  },
  {
    "config": "long-term (no short term)",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": false,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700392760143,
      "stability": 2.3065,
      "difficulty": 2.11810397,
      "elapsed_days": 0,
      "scheduled_days": 3,
      "reps": 1,
      "lapses": 0,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700133560143
    },
    "now": 1700137973473,
    "rating": "again",
    "expected": {
      "due": 1700224373473,
      "stability": 0.52337685,
      "difficulty": 7.39450274,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 2,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700137973473
    }
  },
  {
    "config": "long-term (no short term)",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": false,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1700224373473,
      "stability": 0.52337685,
      "difficulty": 7.39450274,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 2,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1700137973473
    },
    "now": 1707149923591,
    "rating": "hard",
    "expected": {
      "due": 1707668323591,
      "stability": 4.93248094,
      "difficulty": 8.25557787,
      "elapsed_days": 81,
      "scheduled_days": 6,
      "reps": 3,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1707149923591
    }
  },
  {
    "config": "long-term (no short term)",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": false,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1707668323591,
      "stability": 4.93248094,
      "difficulty": 8.25557787,
      "elapsed_days": 81,
      "scheduled_days": 6,
      "reps": 3,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1707149923591
    },
    "now": 1709661983005,
    "rating": "good",
    "expected": {
      "due": 1711562783005,
      "stability": 20.13683846,
      "difficulty": 8.24255066,
      "elapsed_days": 29,
      "scheduled_days": 22,
      "reps": 4,
      "lapses": 1,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1709661983005
    }
  },
  {
    "config": "long-term (no short term)",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": false,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1711718871015,
      "stability": 1.3345062,
      "difficulty": 9.83364665,
      "elapsed_days": 0,
      "scheduled_days": 4,
      "reps": 9,
      "lapses": 3,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1711373271015
    },
    "now": 1711389678187,
    "rating": "again",
    "expected": {
      "due": 1711476078187,
      "stability": 0.32189698,
      "difficulty": 9.93054915,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 10,
      "lapses": 4,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1711389678187
    }
  },
  {
    "config": "long-term (no short term)",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": false,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1723075484022,
      "stability": 0.2706957,
      "difficulty": 9.9519235,
      "elapsed_days": 0,
      "scheduled_days": 4,
      "reps": 37,
      "lapses": 12,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1722729884022
    },
    "now": 1724477676260,
    "rating": "hard",
    "expected": {
      "due": 1724650476260,
      "stability": 0.9196977,
      "difficulty": 9.95331295,
      "elapsed_days": 20,
      "scheduled_days": 2,
      "reps": 38,
      "lapses": 12,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1724477676260
    }
  },
  {
    "config": "long-term (no short term)",
    "options": {
      "requestRetention": 0.9,
      "maximumInterval": 365,
      "enableFuzz": true,
      "enableShortTerm": false,
      "learningSteps": [
        "30m",
        "1h"
      ],
      "relearningSteps": [
        "30m"
      ]
    },
    "input": {
      "due": 1790062488302,
      "stability": 0.22821976,
      "difficulty": 9.96946629,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 101,
      "lapses": 23,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1789976088302
    },
    "now": 1789993606931,
    "rating": "again",
    "expected": {
      "due": 1790080006931,
      "stability": 0.07153172,
      "difficulty": 9.97519215,
      "elapsed_days": 0,
      "scheduled_days": 1,
      "reps": 102,
      "lapses": 24,
      "learning_steps": 0,
      "state": 2,
      "last_review": 1789993606931
    }
  }
]

const FIELDS = ['due', 'stability', 'difficulty', 'elapsed_days', 'scheduled_days', 'reps', 'lapses', 'learning_steps', 'state', 'last_review']

test('FSRS default options keep three-button scheduling with DVL-style learning steps', () => {
  assert.equal(FSRS_DEFAULT_OPTIONS.requestRetention, 0.9)
  assert.equal(FSRS_DEFAULT_OPTIONS.maximumInterval, 365)
  assert.equal(FSRS_DEFAULT_OPTIONS.enableFuzz, true)
  assert.deepEqual([...FSRS_DEFAULT_OPTIONS.learningSteps], ['30m', '1h'])
  assert.deepEqual([...FSRS_DEFAULT_OPTIONS.relearningSteps], ['30m'])
})

test('scheduleReview matches ts-fsrs v5.4.0 golden fixtures exactly (all 10 card fields)', () => {
  for (const [i, fx] of TS_FSRS_GOLDEN.entries()) {
    const actual = scheduleReview(fx.input, fx.rating, fx.now, fx.options)
    for (const field of FIELDS) {
      assert.strictEqual(actual[field], fx.expected[field], 'fixture #' + i + ' (' + fx.config + ') field ' + field)
    }
    assert.deepEqual(actual, fx.expected, 'fixture #' + i + ' (' + fx.config + ') full card')
  }
})

test('newReviewCard is JSON-safe and a first Good after a day lands on the 1h learning step, not 3 days', () => {
  const t0 = 1700000000000
  const day = 86400000
  const card = newReviewCard(t0, t0 + day)
  assert.deepEqual(JSON.parse(JSON.stringify(card)), card)
  assert.equal(card.state, 0)
  assert.equal(card.due, t0 + day)

  const now = t0 + day
  const first = scheduleReview(card, 'good', now)
  assert.equal(first.state, 1) // Learning
  assert.equal(first.learning_steps, 1)
  assert.equal(first.scheduled_days, 0)
  assert.equal(first.due, now + 60 * 60 * 1000) // 1h step, not a multi-day jump
  assert.ok(first.due - now < day)

  const second = scheduleReview(first, 'good', first.due)
  assert.equal(second.state, 2) // Review
  assert.equal(second.learning_steps, 0)
  assert.ok(second.scheduled_days >= 1, 'day-level interval after learning steps')
  assert.equal(second.due, first.due + second.scheduled_days * day)
})

test('Again on a new card schedules the first 30m relearning step; 24h due via dueAt is preserved', () => {
  const t0 = 1700000000000
  const card = newReviewCard(t0, t0 + 86400000)
  const again = scheduleReview(card, 'again', t0 + 86400000)
  assert.equal(again.state, 1)
  assert.equal(again.due, t0 + 86400000 + 30 * 60 * 1000)
  const hard = scheduleReview(card, 'hard', t0 + 86400000)
  assert.equal(hard.due, t0 + 86400000 + 45 * 60 * 1000) // (30m + 60m) / 2
})

test('JSON round-trip of stored cards and options yields identical scheduling', () => {
  const t0 = 1700000000000
  let card = newReviewCard(t0, t0 + 86400000)
  let now = t0 + 86400000
  const ratings = ['good', 'good', 'hard', 'again', 'good', 'good', 'good', 'again', 'good', 'good']
  for (const rating of ratings) {
    const options = JSON.parse(JSON.stringify(FSRS_DEFAULT_OPTIONS))
    const a = scheduleReview(JSON.parse(JSON.stringify(card)), rating, now, options)
    const b = scheduleReview(card, rating, now)
    assert.deepEqual(a, b)
    card = a
    now = Math.max(now + 3600000, card.due)
  }
})

test('legacy review items (no fsrs card) migrate smoothly and keep progress', () => {
  const now = 1700000000000
  const legacy = {
    id: 'r1',
    topicId: 't1',
    kind: 'answer',
    qaId: 'q1',
    prompt: 'legacy',
    dueAt: now - 2 * 86400000,
    interval: 5,
    ease: 2.5,
    active: true,
    createdAt: '2023-01-01T00:00:00.000Z',
    updatedAt: '2023-01-01T00:00:00.000Z',
    lastReviewedAt: new Date(now - 7 * 86400000).toISOString(),
  }
  const card = cardFromReviewItem(legacy, now)
  assert.equal(card.state, 2)
  assert.equal(card.stability, 5)
  assert.equal(card.scheduled_days, 5)
  assert.equal(card.due, legacy.dueAt)
  assert.equal(card.last_review, now - 7 * 86400000)
  assert.ok(card.difficulty >= 1 && card.difficulty <= 10)

  const snapshot = JSON.stringify(legacy)
  const rated = applyFsrsRating(legacy, 'good', now)
  assert.equal(JSON.stringify(legacy), snapshot, 'must not mutate the input item')
  assert.equal(rated.id, 'r1')
  assert.equal(rated.active, true)
  assert.equal(rated.lastRating, 'good')
  assert.equal(rated.lastReviewedAt, new Date(now).toISOString())
  assert.ok(rated.fsrs && rated.fsrs.state >= 1)
  assert.equal(rated.dueAt, rated.fsrs.due)
  assert.ok(rated.dueAt > now)
  assert.deepEqual(JSON.parse(JSON.stringify(rated)), rated, 'output must be JSON-safe')
  // legacy ease remains on the item untouched for display compatibility
  assert.equal(rated.ease, 2.5)
})

test('review items created via newReviewCard + applyFsrsRating are deterministic and independent of Math.random', () => {
  const now = 1700000000000
  const item = { id: 'r2', active: true, dueAt: now + 86400000, interval: 1, ease: 2.3, fsrs: newReviewCard(now, now + 86400000) }
  const originalRandom = Math.random
  Math.random = () => { throw new Error('Math.random must not be used by scheduling') }
  try {
    const a = applyFsrsRating(item, 'good', now + 86400000)
    const b = applyFsrsRating(item, 'good', now + 86400000)
    assert.deepEqual(a, b)
    assert.ok(a.fsrs && a.fsrs.due > now)
  } finally {
    Math.random = originalRandom
  }
})

test('invalid ratings are rejected and unsupported cards fail loudly', () => {
  const card = newReviewCard(1700000000000, 1700000000000)
  assert.throws(() => scheduleReview(card, 'nope', 1700000000000), /Invalid review rating/)
  assert.throws(() => scheduleReview(null, 'good', 1700000000000), /must be an object/)
  assert.throws(() => scheduleReview(card, 'good', 'not-a-date'), /Invalid timestamp/)
})
