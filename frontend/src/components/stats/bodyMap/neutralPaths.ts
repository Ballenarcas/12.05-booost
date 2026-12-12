import type { BodyPartShape, BodySilhouetteSpec } from './types'

const FRONT_CX = 362
const BACK_CX = 1086

/**
 * Reflect an SVG path written with absolute M/L/Q/C/Z commands across x = cx.
 * Keeps every coordinate symmetric without duplicating long path strings.
 */
function mirrorPath(d: string, cx: number): string {
  return d.replace(/([MLQCZ])([^MLQCZ]*)/g, (_match, cmd: string, args: string) => {
    if (cmd === 'Z') return 'Z'
    const nums = args.trim().split(/[\s,]+/).filter(Boolean).map(Number)
    const mirrored: string[] = []
    for (let i = 0; i < nums.length; i += 2) {
      const x = (2 * cx - nums[i]).toFixed(1).replace(/\.0$/, '')
      const y = nums[i + 1].toFixed(1).replace(/\.0$/, '')
      mirrored.push(`${x} ${y}`)
    }
    return `${cmd} ${mirrored.join(' ')}`
  })
}

function symPart(slug: string, leftPaths: string[], cx: number): BodyPartShape {
  return {
    slug,
    path: {
      left: leftPaths,
      right: leftPaths.map((d) => mirrorPath(d, cx)),
    },
  }
}

function shiftPartX(part: BodyPartShape, dx: number): BodyPartShape {
  const shift = (d: string) =>
    d.replace(/([MLQCZ])([^MLQCZ]*)/g, (_m, cmd: string, args: string) => {
      if (cmd === 'Z') return 'Z'
      const nums = args.trim().split(/[\s,]+/).filter(Boolean).map(Number)
      const shifted: string[] = []
      for (let i = 0; i < nums.length; i += 2) {
        const x = (nums[i] + dx).toFixed(1).replace(/\.0$/, '')
        const y = nums[i + 1].toFixed(1).replace(/\.0$/, '')
        shifted.push(`${x} ${y}`)
      }
      return `${cmd} ${shifted.join(' ')}`
    })

  return {
    slug: part.slug,
    path: {
      common: part.path.common?.map(shift),
      left: part.path.left?.map(shift),
      right: part.path.right?.map(shift),
    },
  }
}

// Half-outline from top-center head (362, 108) down the left side to bottom-center groin (362, 744)
// and feet, then mirrored cleanly for a continuous closed neutral silhouette.
const NEUTRAL_HALF_OUTLINE_LEFT = [
  'M 362 108',
  'C 334 108 316 128 317 158',
  'C 314 164 313 176 318 184',
  'C 320 202 329 224 338 232',
  'Q 339 258 328 274',
  'C 309 286 286 293 262 296',
  'C 232 300 206 322 199 354',
  'C 194 378 195 404 196 424',
  'C 184 446 180 472 178 498',
  'C 161 526 150 556 142 592',
  'L 124 676',
  'C 119 694 108 702 96 712',
  'C 80 726 71 744 68 756',
  'C 66 764 73 768 80 762',
  'L 92 752',
  'L 80 792',
  'C 78 802 86 806 92 798',
  'L 106 774',
  'L 102 808',
  'C 102 816 110 818 114 810',
  'L 126 776',
  'L 126 804',
  'C 128 812 135 812 138 802',
  'L 146 760',
  'C 151 738 156 716 156 694',
  'C 162 672 184 624 208 578',
  'C 220 554 226 528 228 504',
  'C 238 486 244 468 248 450',
  'C 254 472 261 496 265 516',
  'C 267 546 263 584 256 620',
  'C 246 664 240 708 240 756',
  'C 240 806 245 860 256 908',
  'C 260 924 256 952 254 980',
  'C 246 1044 250 1114 264 1184',
  'C 269 1212 269 1242 266 1272',
  'C 263 1288 252 1304 244 1318',
  'C 239 1327 244 1338 256 1340',
  'C 268 1344 282 1348 296 1348',
  'C 308 1348 313 1338 311 1320',
  'C 309 1302 314 1282 312 1256',
  'C 308 1226 310 1192 316 1158',
  'C 322 1126 329 1094 328 1054',
  'C 327 1026 323 1004 328 984',
  'C 334 958 334 934 338 912',
  'C 346 864 354 812 356 752',
  'L 362 752',
].join(' ')

function buildClosedNeutralOutline(cx: number): string {
  const left = cx === FRONT_CX ? NEUTRAL_HALF_OUTLINE_LEFT : shiftPartX({ slug: '', path: { common: [NEUTRAL_HALF_OUTLINE_LEFT] } }, cx - FRONT_CX).path.common![0]
  const right = mirrorPath(left, cx)
  // Reverse the mirrored right segments back up to top-center isn't needed if we draw right as M 362 752 ...
  // Simplest clean closed stroke: draw left + right as two joined subpaths from top-center to groin.
  return `${left} ${right}`
}

const neutralFrontParts: BodyPartShape[] = [
  {
    slug: 'head',
    path: {
      common: [
        'M 362 112 C 336 112 321 132 322 162 C 322 192 337 224 362 228 C 387 224 402 192 402 162 C 403 132 388 112 362 112 Z',
      ],
    },
  },
  symPart(
    'neck',
    [
      'M 340 232 C 340 252 336 270 326 284 L 358 302 L 360 236 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'trapezius',
    [
      'M 326 278 C 308 288 282 296 254 300 C 266 314 294 318 328 310 C 336 306 338 292 326 278 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'deltoids',
    [
      'M 250 302 C 222 308 202 334 202 368 C 202 386 210 398 224 404 C 240 390 250 356 256 322 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'chest',
    [
      'M 262 324 C 264 316 286 312 322 314 C 344 315 356 324 358 346 C 359 374 356 404 348 416 C 332 426 292 424 270 408 C 254 396 254 352 262 324 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'biceps',
    [
      'M 224 408 C 206 414 196 446 196 482 C 196 508 206 528 220 532 C 234 526 242 496 244 462 C 245 436 238 414 224 408 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'triceps',
    [
      'M 244 446 C 242 478 234 510 222 528 C 232 526 242 504 248 476 C 250 462 248 450 244 446 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'forearm',
    [
      'M 194 538 C 176 566 164 606 158 648 C 155 670 154 686 158 696 C 170 698 182 686 192 664 C 204 636 216 592 218 556 C 218 542 206 534 194 538 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'hands',
    [
      'M 148 702 C 132 714 110 732 88 756 C 82 764 90 772 100 764 L 112 754 L 100 792 C 100 800 108 802 114 794 L 128 768 L 128 802 C 130 808 138 808 140 798 L 152 752 C 156 732 158 714 148 702 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'abs',
    [
      'M 322 428 C 334 426 350 426 358 432 L 358 474 C 346 478 326 478 318 470 C 314 456 316 438 322 428 Z',
      'M 318 482 C 330 484 348 484 358 482 L 358 526 C 344 530 326 528 318 520 C 314 508 314 494 318 482 Z',
      'M 318 534 C 330 536 348 536 358 534 L 358 576 C 344 580 326 578 318 570 C 314 558 314 544 318 534 Z',
      'M 320 584 C 334 584 350 584 358 586 L 358 692 C 340 684 326 644 320 584 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'obliques',
    [
      'M 268 424 C 282 436 298 446 312 452 L 310 508 C 292 498 274 476 266 446 Z',
      'M 272 486 C 284 504 298 516 310 522 L 310 572 C 292 562 276 540 270 512 Z',
      'M 268 538 C 280 560 296 576 312 584 L 314 646 C 292 630 272 598 264 562 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'adductors',
    [
      'M 346 742 C 326 756 310 798 308 858 C 310 896 318 920 328 926 C 340 886 350 818 352 754 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'quadriceps',
    [
      'M 254 718 C 246 778 250 854 266 916 C 276 950 292 970 308 972 C 314 950 314 912 310 866 C 304 804 282 746 254 718 Z',
      'M 264 704 C 292 722 316 766 322 832 C 326 882 324 928 314 962 C 300 946 286 906 274 846 C 264 794 260 742 264 704 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'knees',
    [
      'M 274 982 C 286 976 306 978 318 988 C 322 1004 316 1024 302 1030 C 284 1030 270 1012 274 982 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'tibialis',
    [
      'M 284 1044 C 276 1094 274 1158 282 1222 C 286 1244 294 1252 300 1240 C 302 1192 298 1114 294 1052 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'calves',
    [
      'M 264 1052 C 254 1092 254 1144 268 1196 C 274 1212 280 1202 278 1172 C 274 1126 274 1084 278 1054 Z',
      'M 302 1056 C 314 1084 320 1122 312 1172 C 308 1196 302 1200 300 1172 C 298 1128 298 1086 302 1056 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'ankles',
    [
      'M 274 1252 C 284 1244 298 1246 306 1258 L 308 1294 C 294 1298 278 1292 270 1278 Z',
    ],
    FRONT_CX,
  ),
  symPart(
    'feet',
    [
      'M 270 1292 C 258 1304 246 1320 246 1330 C 254 1338 284 1344 304 1340 C 310 1334 310 1312 306 1294 Z',
    ],
    FRONT_CX,
  ),
]

const neutralBackParts: BodyPartShape[] = [
  {
    slug: 'head',
    path: {
      common: [
        'M 1086 112 C 1060 112 1045 132 1046 162 C 1046 192 1061 220 1086 224 C 1111 220 1126 192 1126 162 C 1127 132 1112 112 1086 112 Z',
      ],
    },
  },
  symPart(
    'neck',
    [
      'M 1064 226 C 1064 248 1060 264 1052 276 L 1084 282 L 1084 228 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'trapezius',
    [
      'M 1052 278 C 1030 288 1004 296 978 302 C 1006 318 1036 336 1064 358 C 1076 368 1082 356 1084 328 L 1084 284 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'deltoids',
    [
      'M 974 304 C 946 310 926 336 926 370 C 926 388 934 400 948 404 C 966 390 976 358 982 324 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'upper-back',
    [
      'M 984 328 C 1008 338 1036 354 1060 374 C 1074 388 1080 416 1080 454 C 1064 472 1028 486 998 482 C 980 462 974 402 984 328 Z',
      'M 988 476 C 1018 488 1054 484 1074 468 C 1074 504 1066 534 1044 548 C 1016 544 994 514 988 476 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'lower-back',
    [
      'M 1040 554 C 1058 544 1074 530 1082 518 L 1082 628 C 1060 624 1042 612 1034 590 C 1032 574 1034 562 1040 554 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'triceps',
    [
      'M 948 408 C 930 416 920 448 920 486 C 920 512 930 530 946 534 C 960 526 968 494 968 458 C 968 432 960 414 948 408 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'forearm',
    [
      'M 918 538 C 900 566 888 606 882 648 C 879 670 878 686 882 696 C 894 698 906 686 916 664 C 928 636 940 592 942 556 C 942 542 930 534 918 538 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'hands',
    [
      'M 872 702 C 856 714 834 732 812 756 C 806 764 814 772 824 764 L 836 754 L 824 792 C 824 800 832 802 838 794 L 852 768 L 852 802 C 854 808 862 808 864 798 L 876 752 C 880 732 882 714 872 702 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'gluteal',
    [
      'M 988 634 C 1018 626 1054 628 1078 644 L 1078 758 C 1052 778 1010 778 982 750 C 972 714 974 668 988 634 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'adductors',
    [
      'M 1074 768 C 1060 792 1050 842 1048 902 C 1054 916 1064 906 1070 868 C 1076 830 1078 792 1074 768 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'hamstring',
    [
      'M 982 768 C 1006 786 1038 788 1062 778 C 1064 836 1054 906 1040 966 C 1022 982 998 974 986 944 C 974 892 972 824 982 768 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'calves',
    [
      'M 986 1044 C 976 1084 976 1138 990 1192 C 1004 1218 1026 1216 1036 1184 C 1048 1142 1046 1088 1034 1046 C 1018 1036 1000 1036 986 1044 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'ankles',
    [
      'M 998 1252 C 1008 1244 1022 1246 1030 1258 L 1032 1294 C 1018 1298 1002 1292 994 1278 Z',
    ],
    BACK_CX,
  ),
  symPart(
    'feet',
    [
      'M 994 1292 C 982 1304 970 1320 970 1330 C 978 1338 1008 1344 1028 1340 C 1034 1334 1034 1312 1030 1294 Z',
    ],
    BACK_CX,
  ),
]

export const NEUTRAL_FRONT: BodySilhouetteSpec = {
  viewBox: '0 0 724 1448',
  outlinePath: buildClosedNeutralOutline(FRONT_CX),
  parts: neutralFrontParts,
}

export const NEUTRAL_BACK: BodySilhouetteSpec = {
  viewBox: '724 0 724 1448',
  outlinePath: buildClosedNeutralOutline(BACK_CX),
  parts: neutralBackParts,
}
