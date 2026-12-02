import { z } from 'zod'
import { Type, type FunctionDeclaration, type Schema } from '@google/genai'
import type { GeometryNode, SceneMutation } from './types'

export const vec2Schema = z.tuple([z.number().finite(), z.number().finite()])
export const vec3Schema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite()
])

export const materialPatternSchema = z.object({
  type: z.enum(['wood', 'marble', 'concrete', 'checker', 'brushed_metal', 'fabric']),
  primaryColor: z.string().min(1),
  secondaryColor: z.string().min(1),
  scale: z.number().positive().max(100).optional()
})

export const materialSpecSchema = z.object({
  color: z.string().min(1),
  roughness: z.number().min(0).max(1),
  metalness: z.number().min(0).max(1),
  transmission: z.number().min(0).max(1).optional(),
  ior: z.number().min(1).max(3).optional(),
  emissive: z.string().optional(),
  emissiveIntensity: z.number().min(0).max(20).optional(),
  pattern: materialPatternSchema.optional()
})

const baseFields = {
  name: z.string().optional(),
  position: vec3Schema.optional(),
  rotation: vec3Schema.optional(),
  scale: vec3Schema.optional(),
  material: materialSpecSchema.optional()
}

export const latheSpecSchema = z.object({
  points: z.array(vec2Schema).min(2),
  segments: z.number().int().min(3).max(128).optional(),
  phiLength: z.number().positive().max(Math.PI * 2 + 0.001).optional()
})

export const extrudeSpecSchema = z.object({
  contour: z.array(vec2Schema).min(3),
  holes: z.array(z.array(vec2Schema).min(3)).optional(),
  depth: z.number().positive().max(500),
  bevelEnabled: z.boolean().optional(),
  bevelThickness: z.number().min(0).max(5).optional(),
  bevelSize: z.number().min(0).max(5).optional()
})

export const tubeSpecSchema = z.object({
  curvePoints: z.array(vec3Schema).min(2),
  tubularSegments: z.number().int().min(4).max(256).optional(),
  radius: z.number().positive().max(50),
  radialSegments: z.number().int().min(3).max(64).optional(),
  closed: z.boolean().optional()
})

export const heightfieldSpecSchema = z.object({
  width: z.number().positive().max(500),
  depth: z.number().positive().max(500),
  segments: z.number().int().min(2).max(128),
  amplitude: z.number().min(0).max(100),
  frequency: z.number().positive().max(50),
  seed: z.number().finite()
})

export const geometryNodeSchema: z.ZodType<GeometryNode> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('box'),
      ...baseFields,
      params: z
        .array(z.number().finite())
        .min(3)
        .max(6)
        .refine((p) => p[0] > 0 && p[1] > 0 && p[2] > 0, {
          message: 'Box width, height, and depth must be positive'
        })
    }),
    z.object({
      type: z.literal('sphere'),
      ...baseFields,
      params: z
        .array(z.number().finite())
        .min(1)
        .max(7)
        .refine((p) => p[0] > 0, { message: 'Sphere radius must be positive' })
    }),
    z.object({
      type: z.literal('cylinder'),
      ...baseFields,
      params: z
        .array(z.number().finite())
        .min(2)
        .max(5)
        .refine(
          (p) =>
            p.length === 2
              ? p[0] > 0 && p[1] > 0
              : p[0] >= 0 && p[1] >= 0 && p[2] > 0 && (p[0] > 0 || p[1] > 0),
          {
            message: 'Cylinder height must be positive and at least one radius > 0'
          }
        )
    }),
    z.object({
      type: z.literal('cone'),
      ...baseFields,
      params: z
        .array(z.number().finite())
        .min(2)
        .max(4)
        .refine((p) => p[0] > 0 && p[1] > 0, {
          message: 'Cone radius and height must be positive'
        })
    }),
    z.object({
      type: z.literal('torus'),
      ...baseFields,
      params: z
        .array(z.number().finite())
        .min(2)
        .max(5)
        .refine((p) => p[0] > 0 && p[1] > 0, {
          message: 'Torus radius and tube must be positive'
        })
    }),
    z.object({
      type: z.literal('capsule'),
      ...baseFields,
      params: z
        .array(z.number().finite())
        .min(2)
        .max(4)
        .refine((p) => p[0] > 0 && p[1] > 0, {
          message: 'Capsule radius and length must be positive'
        })
    }),
    z.object({
      type: z.literal('lathe'),
      ...baseFields,
      lathe: latheSpecSchema
    }),
    z.object({
      type: z.literal('extrude'),
      ...baseFields,
      extrude: extrudeSpecSchema
    }),
    z.object({
      type: z.literal('tube'),
      ...baseFields,
      tube: tubeSpecSchema
    }),
    z.object({
      type: z.literal('heightfield'),
      ...baseFields,
      heightfield: heightfieldSpecSchema
    }),
    z.object({
      type: z.literal('csg'),
      ...baseFields,
      csg: z.object({
        op: z.enum(['union', 'subtract', 'intersect']),
        base: geometryNodeSchema,
        target: geometryNodeSchema
      })
    }),
    z.object({
      type: z.literal('group'),
      ...baseFields,
      children: z.array(geometryNodeSchema).min(1)
    })
  ])
)

export const createMathObjectArgsSchema = z.object({
  name: z.string().min(1).max(80),
  rootNode: geometryNodeSchema,
  position: vec3Schema,
  rotation: vec3Schema.optional(),
  scale: vec3Schema.optional()
})

export const updateObjectArgsSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80).optional(),
  position: vec3Schema.optional(),
  rotation: vec3Schema.optional(),
  scale: vec3Schema.optional(),
  replaceRootNode: geometryNodeSchema.optional()
})

export const deleteObjectArgsSchema = z.object({
  id: z.string().min(1)
})

export const sceneLightSchema = z.object({
  id: z.string().optional(),
  type: z.enum(['point', 'spot']),
  position: vec3Schema,
  target: vec3Schema.optional(),
  color: z.string().min(1),
  intensity: z.number().min(0).max(500),
  distance: z.number().min(0).max(200).optional(),
  angle: z.number().positive().max(Math.PI / 2).optional(),
  penumbra: z.number().min(0).max(1).optional(),
  castShadow: z.boolean().optional()
})

export const setEnvironmentArgsSchema = z.object({
  preset: z.enum(['studio', 'daylight', 'dusk', 'night', 'sunset']).optional(),
  backgroundColor: z.string().min(1).optional(),
  ambientIntensity: z.number().min(0).max(5).optional(),
  sunPosition: vec3Schema.optional(),
  sunColor: z.string().min(1).optional(),
  sunIntensity: z.number().min(0).max(10).optional(),
  lights: z.array(sceneLightSchema).max(12).optional(),
  fog: z
    .object({
      enabled: z.boolean(),
      color: z.string().min(1).optional(),
      near: z.number().min(0).max(500).optional(),
      far: z.number().positive().max(2000).optional()
    })
    .optional()
})

export const clearSceneArgsSchema = z.object({})

export const sceneDocumentSchema = z.object({
  version: z.literal(1),
  objects: z.array(
    z
      .object({
        id: z.string().min(1),
        name: z.string().min(1),
        rootNode: geometryNodeSchema.optional(),
        importedGlb: z
          .object({
            fileName: z.string().min(1),
            dataBase64: z.string().min(1)
          })
          .optional(),
        position: vec3Schema,
        rotation: vec3Schema,
        scale: vec3Schema,
        visible: z.boolean()
      })
      .refine((obj) => Boolean(obj.rootNode || obj.importedGlb), {
        message: 'SceneObject must define either rootNode or importedGlb'
      })
  ),
  environment: z.object({
    preset: z.enum(['studio', 'daylight', 'dusk', 'night', 'sunset']),
    backgroundColor: z.string().min(1),
    ambientIntensity: z.number().min(0).max(5),
    sunPosition: vec3Schema,
    sunColor: z.string().min(1),
    sunIntensity: z.number().min(0).max(10),
    lights: z.array(sceneLightSchema).default([]),
    fog: z.object({
      enabled: z.boolean(),
      color: z.string().min(1),
      near: z.number().min(0),
      far: z.number().positive()
    })
  })
})

const TYPE_ALIASES: Record<string, string> = {
  cube: 'box',
  cuboid: 'box',
  rect: 'box',
  rectangle: 'box',
  ball: 'sphere',
  ellipsoid: 'sphere',
  orb: 'sphere',
  disc: 'cylinder',
  disk: 'cylinder',
  pipe: 'tube',
  spline: 'tube',
  curve: 'tube',
  revolve: 'lathe',
  boolean: 'csg',
  composite: 'group',
  assembly: 'group'
}

/**
 * Normalizes minor LLM formatting quirks before strict Zod validation
 * (e.g. inferring `type` from present geometry sub-keys or mapping common aliases).
 */
function normalizeGeometryNodeInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const obj = { ...(raw as Record<string, unknown>) }

  const rawType = obj.type ?? obj.kind ?? obj.shape ?? obj.nodeType
  if (typeof rawType === 'string') {
    const lower = rawType.trim().toLowerCase()
    obj.type = TYPE_ALIASES[lower] ?? lower
  } else {
    if (obj.csg && typeof obj.csg === 'object') obj.type = 'csg'
    else if (Array.isArray(obj.children)) obj.type = 'group'
    else if (obj.lathe && typeof obj.lathe === 'object') obj.type = 'lathe'
    else if (obj.extrude && typeof obj.extrude === 'object') obj.type = 'extrude'
    else if (obj.tube && typeof obj.tube === 'object') obj.type = 'tube'
    else if (obj.heightfield && typeof obj.heightfield === 'object') obj.type = 'heightfield'
  }

  if (obj.type === 'group' && Array.isArray(obj.children)) {
    obj.children = obj.children.map(normalizeGeometryNodeInput)
  } else if (obj.type === 'csg' && obj.csg && typeof obj.csg === 'object') {
    const csgObj = { ...(obj.csg as Record<string, unknown>) }
    if (csgObj.base !== undefined) csgObj.base = normalizeGeometryNodeInput(csgObj.base)
    if (csgObj.target !== undefined) csgObj.target = normalizeGeometryNodeInput(csgObj.target)
    obj.csg = csgObj
  }

  return obj
}

function getValueAtPath(root: unknown, path: (string | number)[]): unknown {
  let cur: unknown = root
  for (const key of path) {
    if (cur && typeof cur === 'object') {
      cur = (cur as Record<string | number, unknown>)[key]
    } else {
      return undefined
    }
  }
  return cur
}

function formatZodError(err: z.ZodError, rawArgs?: unknown): string {
  return err.issues
    .map((issue) => {
      const path = issue.path.join('.') || 'root'
      if (issue.code === 'invalid_union_discriminator') {
        const val = getValueAtPath(rawArgs, issue.path)
        const got = val === undefined ? 'missing' : JSON.stringify(val)
        return `${path}: Invalid type ${got} (must be one of box, sphere, cylinder, cone, torus, capsule, lathe, extrude, tube, heightfield, csg, group)`
      }
      return `${path}: ${issue.message}`
    })
    .join('; ')
}

export function validateToolCall(
  name: string,
  rawArgs: unknown
): { ok: true; mutation: SceneMutation } | { ok: false; error: string } {
  const args = (rawArgs && typeof rawArgs === 'object' ? { ...(rawArgs as Record<string, unknown>) } : {}) as Record<
    string,
    unknown
  >
  switch (name) {
    case 'create_math_object': {
      if (args.rootNode !== undefined) {
        args.rootNode = normalizeGeometryNodeInput(args.rootNode)
      }
      const parsed = createMathObjectArgsSchema.safeParse(args)
      if (!parsed.success) return { ok: false, error: formatZodError(parsed.error, args) }
      return { ok: true, mutation: { type: 'create_math_object', args: parsed.data } }
    }
    case 'update_object': {
      if (args.replaceRootNode !== undefined) {
        args.replaceRootNode = normalizeGeometryNodeInput(args.replaceRootNode)
      }
      const parsed = updateObjectArgsSchema.safeParse(args)
      if (!parsed.success) return { ok: false, error: formatZodError(parsed.error, args) }
      return { ok: true, mutation: { type: 'update_object', args: parsed.data } }
    }
    case 'delete_object': {
      const parsed = deleteObjectArgsSchema.safeParse(args)
      if (!parsed.success) return { ok: false, error: formatZodError(parsed.error, args) }
      return { ok: true, mutation: { type: 'delete_object', args: parsed.data } }
    }
    case 'set_environment': {
      const parsed = setEnvironmentArgsSchema.safeParse(args)
      if (!parsed.success) return { ok: false, error: formatZodError(parsed.error, args) }
      return { ok: true, mutation: { type: 'set_environment', args: parsed.data } }
    }
    case 'clear_scene': {
      const parsed = clearSceneArgsSchema.safeParse(args)
      if (!parsed.success) return { ok: false, error: formatZodError(parsed.error, args) }
      return { ok: true, mutation: { type: 'clear_scene', args: parsed.data } }
    }
    default:
      return { ok: false, error: `Unknown tool name: ${name}` }
  }
}

const vec3SchemaDecl: Schema = {
  type: Type.ARRAY,
  items: { type: Type.NUMBER },
  description: '3D vector [x, y, z] in meters or radians.'
}

const vec2SchemaDecl: Schema = {
  type: Type.ARRAY,
  items: { type: Type.NUMBER },
  description: '2D point [x, y].'
}

const materialSchemaDecl: Schema = {
  type: Type.OBJECT,
  description: 'Procedural PBR material properties.',
  properties: {
    color: { type: Type.STRING, description: 'Hex color string, e.g. "#8b5a2b".' },
    roughness: { type: Type.NUMBER, description: '0 (mirror) to 1 (matte).' },
    metalness: { type: Type.NUMBER, description: '0 (dielectric) to 1 (metal).' },
    transmission: { type: Type.NUMBER, description: '0 to 1 for glass/translucent.' },
    ior: { type: Type.NUMBER, description: 'Index of refraction, e.g. 1.5 for glass.' },
    emissive: { type: Type.STRING, description: 'Optional emissive hex color.' },
    emissiveIntensity: { type: Type.NUMBER, description: 'Emissive brightness (0-20).' },
    pattern: {
      type: Type.OBJECT,
      description: 'Optional procedural surface texture pattern.',
      properties: {
        type: {
          type: Type.STRING,
          enum: ['wood', 'marble', 'concrete', 'checker', 'brushed_metal', 'fabric']
        },
        primaryColor: { type: Type.STRING },
        secondaryColor: { type: Type.STRING },
        scale: { type: Type.NUMBER }
      },
      required: ['type', 'primaryColor', 'secondaryColor']
    }
  },
  required: ['color', 'roughness', 'metalness']
}

/**
 * Gemini OpenAPI Schema does not support $ref recursion reliably, so we unroll
 * GeometryNode up to `depth` nesting levels. At depth 0 only leaf primitives/math nodes
 * are declared, ensuring every OBJECT schema has non-empty properties.
 */
function buildGeometryNodeDeclaration(depth: number): Schema {
  const leafTypes = [
    'box',
    'sphere',
    'cylinder',
    'cone',
    'torus',
    'capsule',
    'lathe',
    'extrude',
    'tube',
    'heightfield'
  ]
  const allTypes = depth > 0 ? [...leafTypes, 'csg', 'group'] : leafTypes

  const properties: Record<string, Schema> = {
    type: {
      type: Type.STRING,
      enum: allTypes,
      description:
        'Node type: box, sphere, cylinder, cone, torus, capsule, lathe, extrude, tube, heightfield' +
        (depth > 0 ? ', csg, or group.' : '.')
    },
    name: { type: Type.STRING },
    position: vec3SchemaDecl,
    rotation: vec3SchemaDecl,
    scale: vec3SchemaDecl,
    material: materialSchemaDecl,
    params: {
      type: Type.ARRAY,
      items: { type: Type.NUMBER },
      description:
        'For box:[w,h,d,wSeg?,hSeg?,dSeg?]; sphere:[r,wSeg?,hSeg?]; cylinder:[radiusTop,radiusBottom,height,radialSeg?] (height is params[2]! Example table leg: [0.03,0.03,0.72,24]); cone:[r,h,radSeg?]; torus:[r,tube,rSeg?,tSeg?,arc?]; capsule:[r,len,capSeg?,radSeg?].'
    },
    lathe: {
      type: Type.OBJECT,
      description: 'Profile spun around Y axis. points must have x >= 0.',
      properties: {
        points: { type: Type.ARRAY, items: vec2SchemaDecl },
        segments: { type: Type.INTEGER },
        phiLength: { type: Type.NUMBER }
      },
      required: ['points']
    },
    extrude: {
      type: Type.OBJECT,
      description: '2D contour extruded along +Z.',
      properties: {
        contour: { type: Type.ARRAY, items: vec2SchemaDecl },
        holes: {
          type: Type.ARRAY,
          items: { type: Type.ARRAY, items: vec2SchemaDecl }
        },
        depth: { type: Type.NUMBER },
        bevelEnabled: { type: Type.BOOLEAN },
        bevelThickness: { type: Type.NUMBER },
        bevelSize: { type: Type.NUMBER }
      },
      required: ['contour', 'depth']
    },
    tube: {
      type: Type.OBJECT,
      description: '3D CatmullRom spline swept with a circular cross-section.',
      properties: {
        curvePoints: { type: Type.ARRAY, items: vec3SchemaDecl },
        tubularSegments: { type: Type.INTEGER },
        radius: { type: Type.NUMBER },
        radialSegments: { type: Type.INTEGER },
        closed: { type: Type.BOOLEAN }
      },
      required: ['curvePoints', 'radius']
    },
    heightfield: {
      type: Type.OBJECT,
      description: 'Procedural noise displacement surface.',
      properties: {
        width: { type: Type.NUMBER },
        depth: { type: Type.NUMBER },
        segments: { type: Type.INTEGER },
        amplitude: { type: Type.NUMBER },
        frequency: { type: Type.NUMBER },
        seed: { type: Type.NUMBER }
      },
      required: ['width', 'depth', 'segments', 'amplitude', 'frequency', 'seed']
    }
  }

  if (depth > 0) {
    const childSchema = buildGeometryNodeDeclaration(depth - 1)
    properties.csg = {
      type: Type.OBJECT,
      description: 'CSG boolean operation combining base and target.',
      properties: {
        op: { type: Type.STRING, enum: ['union', 'subtract', 'intersect'] },
        base: childSchema,
        target: childSchema
      },
      required: ['op', 'base', 'target']
    }
    properties.children = {
      type: Type.ARRAY,
      items: childSchema,
      description: 'Child GeometryNodes inside a group.'
    }
  }

  return {
    type: Type.OBJECT,
    properties,
    required: ['type']
  }
}

const rootNodeDecl = buildGeometryNodeDeclaration(3)

export const GEMINI_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'create_math_object',
    description:
      'Spawn ONE distinct procedural or CSG 3D object in the scene. Issue separate create_math_object calls for each distinct item (e.g. one call for a table, another call for a bowl on top) — never bundle separate props inside one group. Y-up (1 unit = 1 meter); local bounding box min-Y is automatically grounded to y=0 when position[1]=0.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Human-readable object name.' },
        rootNode: rootNodeDecl,
        position: vec3SchemaDecl,
        rotation: vec3SchemaDecl,
        scale: vec3SchemaDecl
      },
      required: ['name', 'rootNode', 'position']
    }
  },
  {
    name: 'update_object',
    description:
      'Move, rotate, scale, rename, or replace the geometry tree of an existing object by its ID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Object ID from SceneSnapshot.' },
        name: { type: Type.STRING },
        position: vec3SchemaDecl,
        rotation: vec3SchemaDecl,
        scale: vec3SchemaDecl,
        replaceRootNode: rootNodeDecl
      },
      required: ['id']
    }
  },
  {
    name: 'delete_object',
    description: 'Delete an object from the scene by its ID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING, description: 'Object ID from SceneSnapshot.' }
      },
      required: ['id']
    }
  },
  {
    name: 'set_environment',
    description:
      'Update scene atmosphere, sky/background color, sun lighting, local point/spot lights, and fog.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        preset: {
          type: Type.STRING,
          enum: ['studio', 'daylight', 'dusk', 'night', 'sunset']
        },
        backgroundColor: { type: Type.STRING },
        ambientIntensity: { type: Type.NUMBER },
        sunPosition: vec3SchemaDecl,
        sunColor: { type: Type.STRING },
        sunIntensity: { type: Type.NUMBER },
        lights: {
          type: Type.ARRAY,
          description:
            'Additional local point or spot lights (replaces previous extra lights). Use intensity 15-80 for room-scale lights (decay=2).',
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              type: { type: Type.STRING, enum: ['point', 'spot'] },
              position: vec3SchemaDecl,
              target: vec3SchemaDecl,
              color: { type: Type.STRING },
              intensity: { type: Type.NUMBER },
              distance: { type: Type.NUMBER },
              angle: { type: Type.NUMBER },
              penumbra: { type: Type.NUMBER },
              castShadow: { type: Type.BOOLEAN }
            },
            required: ['type', 'position', 'color', 'intensity']
          }
        },
        fog: {
          type: Type.OBJECT,
          properties: {
            enabled: { type: Type.BOOLEAN },
            color: { type: Type.STRING },
            near: { type: Type.NUMBER },
            far: { type: Type.NUMBER }
          },
          required: ['enabled']
        }
      }
    }
  },
  {
    name: 'clear_scene',
    description: 'Remove all objects from the scene.'
  }
]
