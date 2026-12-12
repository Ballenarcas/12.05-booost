export interface BodyPartPaths {
  common?: string[]
  left?: string[]
  right?: string[]
}

export interface BodyPartShape {
  slug: string
  path: BodyPartPaths
}

export interface BodySilhouetteSpec {
  viewBox: string
  outlinePath: string
  parts: BodyPartShape[]
}
