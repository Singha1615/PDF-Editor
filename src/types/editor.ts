/**
 * Core editor model.
 *
 * COORDINATE SYSTEM ("page space"):
 * Every editing object is stored in page space: the page's *unrotated* crop box,
 * measured in PDF points (1/72 in), origin at the TOP-LEFT corner, x to the right,
 * y downward. Page space is independent of zoom, device pixel ratio and the page's
 * display rotation, so objects stay attached to page content. See
 * src/lib/pdf/coordinates.ts for conversions to/from the screen and PDF user space.
 */

export type Rotation = 0 | 90 | 180 | 270;

export interface SourceDocument {
  id: string;
  name: string;
  /** Size in bytes of the original file. The bytes live in IndexedDB / memory, never mutated. */
  size: number;
}

export interface PageSource {
  sourceId: string;
  /** Zero-based page index inside the source PDF. */
  index: number;
}

export interface DocPage {
  id: string;
  /** null = a blank page inserted by the user. */
  source: PageSource | null;
  /** Unrotated crop-box size in points. */
  width: number;
  height: number;
  /** /Rotate value of the page in its source document. */
  baseRotation: Rotation;
  /** Additional rotation applied by the user. */
  rotation: Rotation;
}

export type ObjectType =
  | "text"
  | "image"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "ink"
  | "highlight"
  | "redact"
  | "comment"
  | "formText"
  | "formCheckbox";

interface BaseObject {
  id: string;
  pageId: string;
  type: ObjectType;
  /** Center of the object in page space. */
  x: number;
  y: number;
  /** Unrotated size of the object in points. */
  width: number;
  height: number;
  /** Clockwise rotation in degrees, in page space. */
  rotation: number;
  /** 0..1 */
  opacity: number;
  locked?: boolean;
}

export type TextAlign = "left" | "center" | "right";

export interface TextObject extends BaseObject {
  type: "text";
  text: string;
  fontFamily: FontFamilyId;
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: TextAlign;
  lineHeight: number;
}

export interface ImageCrop {
  /** Fractions (0..1) of the natural image trimmed from each edge. */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ImageObject extends BaseObject {
  type: "image";
  assetId: string;
  mime: "image/png" | "image/jpeg";
  naturalWidth: number;
  naturalHeight: number;
  crop: ImageCrop;
  /** True when the image was created by the signature tool. */
  isSignature?: boolean;
}

export interface ShapeObject extends BaseObject {
  type: "rect" | "ellipse" | "highlight" | "redact";
  stroke: string | null;
  strokeWidth: number;
  fill: string | null;
}

/** Lines and arrows are horizontal segments in local space; length = width, angle = rotation. */
export interface LineObject extends BaseObject {
  type: "line" | "arrow";
  stroke: string;
  strokeWidth: number;
}

export interface InkObject extends BaseObject {
  type: "ink";
  /** Points normalised to the object box: each value in [-0.5, 0.5]. */
  points: [number, number][];
  stroke: string;
  strokeWidth: number;
}

export interface CommentObject extends BaseObject {
  type: "comment";
  text: string;
  author: string;
  color: string;
}

export interface FormFieldObject extends BaseObject {
  type: "formText" | "formCheckbox";
  name: string;
  /** Default value for new fields. */
  value: string | boolean;
}

export type EditObject =
  | TextObject
  | ImageObject
  | ShapeObject
  | LineObject
  | InkObject
  | CommentObject
  | FormFieldObject;

export type FontFamilyId = "sarabun" | "helvetica" | "times" | "courier";

export interface WatermarkSettings {
  enabled: boolean;
  text: string;
  fontSize: number;
  color: string;
  opacity: number;
  rotation: number;
}

export type PageNumberPosition =
  | "bottom-center"
  | "bottom-right"
  | "bottom-left"
  | "top-center"
  | "top-right"
  | "top-left";

export interface PageNumberSettings {
  enabled: boolean;
  /** Use {n} for the page number and {total} for the page count. */
  format: string;
  position: PageNumberPosition;
  fontSize: number;
  color: string;
  startAt: number;
}

export interface MetadataSettings {
  title: string;
  author: string;
  subject: string;
  keywords: string;
}

export type FormFieldValue = string | boolean | string[];

export interface OcrWord {
  text: string;
  /** Page-space bounding box. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Clockwise rotation of the reading direction in page space (0/90/180/270). */
  rotation: number;
  confidence: number;
}

export interface OcrPageResult {
  pageId: string;
  language: string;
  text: string;
  words: OcrWord[];
  createdAt: number;
}

/** The part of the project that undo/redo tracks. It never contains PDF bytes. */
export interface DocModel {
  pages: DocPage[];
  /** Objects per page id, in z-order (first = bottom). */
  objects: Record<string, EditObject[]>;
  watermark: WatermarkSettings;
  pageNumbers: PageNumberSettings;
  metadata: MetadataSettings;
  formValues: Record<string, FormFieldValue>;
  /** Add an invisible OCR text layer for these page ids on export. */
  ocrLayerPages: string[];
}

export type Tool =
  | "select"
  | "textSelect"
  | "text"
  | "editText"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "ink"
  | "highlight"
  | "redact"
  | "comment"
  | "formText"
  | "formCheckbox";
