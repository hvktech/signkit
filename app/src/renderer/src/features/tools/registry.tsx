import type { ComponentType, ReactNode } from 'react'
import {
  Combine, Scissors, LayoutGrid, Minimize2, RotateCw, Hash, Stamp, Images, FileImage, Lock, Unlock,
  Info, Layers, Crop, EyeOff, ScanText, FileType2
} from 'lucide-react'
import MergeTool from './tools/Merge'
import SplitTool from './tools/Split'
import OrganizeTool from './tools/Organize'
import CompressTool from './tools/Compress'
import RedactTool from './tools/Redact'
import { CropTool, FlattenTool, MetadataTool, RotateTool } from './tools/PageTools'
import { PageNumbersTool, WatermarkTool } from './tools/Stamp'
import { ImagesToPdfTool, PdfToImagesTool } from './tools/Images'
import { ProtectTool, UnlockTool } from './tools/Security'
import { LinearizeTool, PdfaTool, RepairTool } from './tools/Maintenance'
import { Wrench, Globe, Archive } from 'lucide-react'
import OcrTool from './tools/Ocr'
import OfficeToPdfTool from './tools/Office'

export type Group = 'Organize' | 'Optimize' | 'Convert' | 'Security' | 'Edit'
export const GROUPS: Group[] = ['Organize', 'Optimize', 'Convert', 'Security', 'Edit']

export interface ToolDef { key: string; title: string; desc: string; group: Group; icon: ReactNode; Component: ComponentType }

const i = 'size-5'
export const TOOLS: ToolDef[] = [
  { key: 'merge', title: 'Merge PDF', desc: 'Combine several PDFs into one, in the order you choose.', group: 'Organize', icon: <Combine className={i} />, Component: MergeTool },
  { key: 'split', title: 'Split PDF', desc: 'Split by page ranges, every N pages, or pick pages to extract.', group: 'Organize', icon: <Scissors className={i} />, Component: SplitTool },
  { key: 'organize', title: 'Organize pages', desc: 'Reorder, rotate, delete, duplicate and insert pages.', group: 'Organize', icon: <LayoutGrid className={i} />, Component: OrganizeTool },
  { key: 'rotate', title: 'Rotate PDF', desc: 'Rotate all pages or just the ones you select.', group: 'Organize', icon: <RotateCw className={i} />, Component: RotateTool },
  { key: 'compress', title: 'Compress PDF', desc: 'Make files smaller for email and upload.', group: 'Optimize', icon: <Minimize2 className={i} />, Component: CompressTool },
  { key: 'flatten', title: 'Flatten form', desc: 'Lock filled-in form fields into the page.', group: 'Optimize', icon: <Layers className={i} />, Component: FlattenTool },
  { key: 'linearize', title: 'Optimize for web', desc: 'Fast first-page display when the PDF is opened online.', group: 'Optimize', icon: <Globe className={i} />, Component: LinearizeTool },
  { key: 'repair', title: 'Repair PDF', desc: 'Fix damaged or corrupted PDFs that won’t open.', group: 'Optimize', icon: <Wrench className={i} />, Component: RepairTool },
  { key: 'pdfa', title: 'PDF/A archive prep', desc: 'Prepare a PDF/A-2b copy for long-term archiving (not certified).', group: 'Optimize', icon: <Archive className={i} />, Component: PdfaTool },
  { key: 'images-to-pdf', title: 'Images to PDF', desc: 'Turn JPG and PNG images into a PDF.', group: 'Convert', icon: <Images className={i} />, Component: ImagesToPdfTool },
  { key: 'pdf-to-images', title: 'PDF to images', desc: 'Export pages as PNG or JPG at any resolution.', group: 'Convert', icon: <FileImage className={i} />, Component: PdfToImagesTool },
  { key: 'office-to-pdf', title: 'Office to PDF', desc: 'Convert Word, Excel and PowerPoint files to PDF.', group: 'Convert', icon: <FileType2 className={i} />, Component: OfficeToPdfTool },
  { key: 'ocr', title: 'OCR PDF', desc: 'Make scanned PDFs searchable and selectable.', group: 'Convert', icon: <ScanText className={i} />, Component: OcrTool },
  { key: 'protect', title: 'Protect PDF', desc: 'Add a password and limit printing, copying or editing.', group: 'Security', icon: <Lock className={i} />, Component: ProtectTool },
  { key: 'unlock', title: 'Unlock PDF', desc: 'Remove a password you know from a PDF.', group: 'Security', icon: <Unlock className={i} />, Component: UnlockTool },
  { key: 'redact', title: 'Redact', desc: 'Permanently black out sensitive content.', group: 'Security', icon: <EyeOff className={i} />, Component: RedactTool },
  { key: 'metadata', title: 'Edit metadata', desc: 'Change or remove title, author and keywords.', group: 'Security', icon: <Info className={i} />, Component: MetadataTool },
  { key: 'page-numbers', title: 'Page numbers', desc: 'Add page numbers in the style you want.', group: 'Edit', icon: <Hash className={i} />, Component: PageNumbersTool },
  { key: 'watermark', title: 'Watermark', desc: 'Stamp text or an image over your pages.', group: 'Edit', icon: <Stamp className={i} />, Component: WatermarkTool },
  { key: 'crop', title: 'Crop PDF', desc: 'Trim page margins on all or selected pages.', group: 'Edit', icon: <Crop className={i} />, Component: CropTool }
]
