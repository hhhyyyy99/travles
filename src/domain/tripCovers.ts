import type { TripSummary } from '@hailar/domain'

export type TripCoverPreset = {
  id: string
  label: string
  subtitle: string
  keywords: readonly string[]
  gradient: string
  accent: string
  imageUrl: string
}

export type ResolvedTripCover = {
  id: string
  label: string
  subtitle: string
  gradient: string
  accent: string
  imageUrl: string
  isCustom: boolean
}

function encodeSvg(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/\s+/g, ' ').trim())}`
}

function buildLandscapeSvg(opts: {
  skyTop: string
  skyBottom: string
  sunColor: string
  sunX: number
  sunY: number
  farHill: string
  midHill: string
  nearHill: string
  waterColor?: string
  accentPath?: string
}): string {
  const water = opts.waterColor
    ? `<rect x="0" y="136" width="400" height="44" fill="${opts.waterColor}" opacity="0.88" />
       <path d="M0 144 Q100 138 200 145 T400 143 L400 180 L0 180 Z" fill="${opts.nearHill}" opacity="0.22" />`
    : ''
  return encodeSvg(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 180" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${opts.skyTop}" />
          <stop offset="100%" stop-color="${opts.skyBottom}" />
        </linearGradient>
      </defs>
      <rect width="400" height="180" fill="url(#sky)" />
      <circle cx="${opts.sunX}" cy="${opts.sunY}" r="22" fill="${opts.sunColor}" opacity="0.85" />
      <path d="M0 118 Q70 76 145 104 T290 92 T400 112 L400 180 L0 180 Z" fill="${opts.farHill}" />
      <path d="M0 132 Q95 96 190 122 T400 114 L400 180 L0 180 Z" fill="${opts.midHill}" />
      ${water}
      <path d="M0 152 Q115 124 235 148 T400 140 L400 180 L0 180 Z" fill="${opts.nearHill}" />
      ${opts.accentPath ?? ''}
    </svg>
  `)
}

export const TRIP_COVER_PRESETS: readonly TripCoverPreset[] = [
  {
    id: 'preset:hulunbeier',
    label: '草原牧歌',
    subtitle: 'GRASSLAND HORIZON',
    keywords: ['呼伦贝尔', '海拉尔', '草原', '满洲里', '额尔古纳', '阿尔山', '内蒙'],
    gradient: 'linear-gradient(135deg, #d7eadf 0%, #94bfa7 55%, #2d6a53 100%)',
    accent: '#236a51',
    imageUrl: buildLandscapeSvg({
      skyTop: '#dfece4',
      skyBottom: '#f5efe0',
      sunColor: '#f3cb85',
      sunX: 312,
      sunY: 46,
      farHill: '#8cb89f',
      midHill: '#538e6f',
      nearHill: '#275c45',
      accentPath:
        '<path d="M165 150 C190 142 225 146 250 162" stroke="#dfece4" stroke-width="2" fill="none" opacity="0.55" />',
    }),
  },
  {
    id: 'preset:west-sichuan',
    label: '雪山圣境',
    subtitle: 'ALPINE PEAKS',
    keywords: ['川西', '稻城', '亚丁', '色达', '康定', '四姑娘山', '折多山', '新都桥', '理塘'],
    gradient: 'linear-gradient(135deg, #dbe8ef 0%, #8eb0c4 55%, #2f4f63 100%)',
    accent: '#2f5d75',
    imageUrl: buildLandscapeSvg({
      skyTop: '#d4e4ef',
      skyBottom: '#eef4f7',
      sunColor: '#fff5d6',
      sunX: 88,
      sunY: 44,
      farHill: '#92acc0',
      midHill: '#4e6f84',
      nearHill: '#264253',
      waterColor: '#7ea6bc',
      accentPath:
        '<polygon points="145,104 176,66 208,108" fill="#f7fafc" opacity="0.92" /><polygon points="245,98 278,60 310,104" fill="#f7fafc" opacity="0.88" />',
    }),
  },
  {
    id: 'preset:chengdu',
    label: '锦官烟火',
    subtitle: 'MISTY BAMBOO & TEA',
    keywords: ['成都', '四川', '乐山', '峨眉', '都江堰', '青城山', '重庆'],
    gradient: 'linear-gradient(135deg, #e5ebe2 0%, #9ab49d 55%, #375c4a 100%)',
    accent: '#3a6b52',
    imageUrl: buildLandscapeSvg({
      skyTop: '#e7ece4',
      skyBottom: '#f4e6d8',
      sunColor: '#e4986d',
      sunX: 296,
      sunY: 52,
      farHill: '#9ab4a0',
      midHill: '#5c826b',
      nearHill: '#2c4c3c',
      accentPath:
        '<path d="M58 180 L64 96 M74 180 L76 106 M330 180 L324 94" stroke="#223e30" stroke-width="2.5" opacity="0.45" />',
    }),
  },
  {
    id: 'preset:yunnan',
    label: '风花雪月',
    subtitle: 'ERHAI LAKE DUSK',
    keywords: ['云南', '大理', '丽江', '香格里拉', '昆明', '洱海', '泸沽湖', '西双版纳', '腾冲'],
    gradient: 'linear-gradient(135deg, #f1e3d3 0%, #b8b8cf 52%, #3b5875 100%)',
    accent: '#4a6282',
    imageUrl: buildLandscapeSvg({
      skyTop: '#efe1d1',
      skyBottom: '#d8dbe8',
      sunColor: '#eab07c',
      sunX: 200,
      sunY: 54,
      farHill: '#93a2bd',
      midHill: '#5a708c',
      nearHill: '#2d455e',
      waterColor: '#8ba8be',
    }),
  },
  {
    id: 'preset:jiangnan',
    label: '江南水韵',
    subtitle: 'CANAL & WILLOWS',
    keywords: ['杭州', '苏州', '江南', '西湖', '乌镇', '西塘', '南京', '上海', '扬州'],
    gradient: 'linear-gradient(135deg, #e2ece9 0%, #9abbb2 55%, #34605b 100%)',
    accent: '#2f655f',
    imageUrl: buildLandscapeSvg({
      skyTop: '#e4efec',
      skyBottom: '#f2f6f4',
      sunColor: '#f0cf93',
      sunX: 112,
      sunY: 48,
      farHill: '#9bbab1',
      midHill: '#5b8a80',
      nearHill: '#2d574f',
      waterColor: '#88b3aa',
      accentPath:
        '<path d="M160 152 Q200 128 240 152" stroke="#f2f6f4" stroke-width="3" fill="none" opacity="0.7" />',
    }),
  },
  {
    id: 'preset:northwest',
    label: '大漠孤烟',
    subtitle: 'GOLDEN DUNES & LAKE',
    keywords: ['新疆', '西藏', '拉萨', '青海', '敦煌', '甘南', '喀纳斯', '西北', '伊犁', '甘肃'],
    gradient: 'linear-gradient(135deg, #f3e2c7 0%, #cfa16d 55%, #7d4e2d 100%)',
    accent: '#9a5a32',
    imageUrl: buildLandscapeSvg({
      skyTop: '#f3e1c3',
      skyBottom: '#f8eedc',
      sunColor: '#e88b5a',
      sunX: 300,
      sunY: 44,
      farHill: '#d6a46f',
      midHill: '#b27545',
      nearHill: '#7a4726',
      waterColor: '#6ca4a8',
    }),
  },
  {
    id: 'preset:coast',
    label: '碧海蓝湾',
    subtitle: 'COASTAL BREEZE',
    keywords: ['三亚', '厦门', '青岛', '威海', '大连', '海南', '海边', '海岛', '舟山', '北海'],
    gradient: 'linear-gradient(135deg, #dff0f5 0%, #7eb8cf 55%, #1e5f7c 100%)',
    accent: '#1e6985',
    imageUrl: buildLandscapeSvg({
      skyTop: '#dcf0f7',
      skyBottom: '#f4f8fa',
      sunColor: '#f6cb7a',
      sunX: 98,
      sunY: 44,
      farHill: '#88bdd1',
      midHill: '#4c91ad',
      nearHill: '#1d566e',
      waterColor: '#58a3be',
      accentPath: '<polygon points="285,136 285,104 303,136" fill="#ffffff" opacity="0.82" />',
    }),
  },
  {
    id: 'preset:default',
    label: '山野慢行',
    subtitle: 'SLOW TRAVEL JOURNEY',
    keywords: [],
    gradient: 'linear-gradient(135deg, #e6efe9 0%, #9ec2ae 55%, #236a51 100%)',
    accent: '#236a51',
    imageUrl: buildLandscapeSvg({
      skyTop: '#e6efe9',
      skyBottom: '#f5f8f6',
      sunColor: '#eab97a',
      sunX: 288,
      sunY: 48,
      farHill: '#9dc0ac',
      midHill: '#578c70',
      nearHill: '#236a51',
    }),
  },
]

const DEFAULT_PRESET = TRIP_COVER_PRESETS[TRIP_COVER_PRESETS.length - 1]!

/**
 * Deterministically resolve a Trip Cover from explicit `coverImage` when set,
 * otherwise from destination / planningContext / title keywords, falling back
 * to the default curated cover.
 */
export function resolveTripCover(
  trip: Pick<TripSummary, 'title' | 'destination' | 'planningContext' | 'coverImage'>,
): ResolvedTripCover {
  const custom = typeof trip.coverImage === 'string' ? trip.coverImage.trim() : ''
  if (custom) {
    const preset = TRIP_COVER_PRESETS.find((item) => item.id === custom || item.imageUrl === custom)
    if (preset) return { ...preset, isCustom: true }
    return {
      id: custom,
      label: '自定义封面',
      subtitle: 'CUSTOM COVER',
      gradient: DEFAULT_PRESET.gradient,
      accent: DEFAULT_PRESET.accent,
      imageUrl: custom,
      isCustom: true,
    }
  }

  const searchable = [trip.destination, trip.planningContext?.destination, trip.title]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')

  if (searchable) {
    for (const preset of TRIP_COVER_PRESETS) {
      if (preset.keywords.some((keyword) => searchable.includes(keyword))) {
        return { ...preset, isCustom: false }
      }
    }
  }

  return { ...DEFAULT_PRESET, isCustom: false }
}
