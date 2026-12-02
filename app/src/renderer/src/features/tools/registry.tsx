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
import { makeMediaTool } from './tools/Media'
import { Eraser, Contrast, AppWindow, ImageDown, Maximize2, RotateCcw, Film, Music, AudioLines, Volume2, VolumeX, Clapperboard, Sparkles, ImagePlay, Frame, FileVideo } from 'lucide-react'

export type Group = 'Organize' | 'Optimize' | 'Convert' | 'Security' | 'Edit' | 'Image' | 'Music' | 'Video'
export const GROUPS: Group[] = ['Organize', 'Optimize', 'Convert', 'Security', 'Edit', 'Image', 'Music', 'Video']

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
  { key: 'crop', title: 'Crop PDF', desc: 'Trim page margins on all or selected pages.', group: 'Edit', icon: <Crop className={i} />, Component: CropTool },
  { key: 'img-cutout', title: 'Remove background', desc: 'Cut out the subject as a transparent PNG. Runs on this PC.', group: 'Image', icon: <Eraser className={i} />, Component: makeMediaTool({ action: 'cutout', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'img-jpg', title: 'Image to JPG', desc: 'Small photos, with a choice of quality.', group: 'Image', icon: <ImageDown className={i} />, Component: makeMediaTool({ action: 'jpg', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'img-png', title: 'Image to PNG', desc: 'Lossless PNG that keeps transparency.', group: 'Image', icon: <FileImage className={i} />, Component: makeMediaTool({ action: 'png', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'img-resize', title: 'Resize image', desc: 'Make images smaller: 50%, 25%, 1080p or 4K.', group: 'Image', icon: <Maximize2 className={i} />, Component: makeMediaTool({ action: 'resize', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'img-crop', title: 'Crop image', desc: 'Crop to square, 4:3, 16:9 or 9:16.', group: 'Image', icon: <Frame className={i} />, Component: makeMediaTool({ action: 'crop', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'img-compress', title: 'Compress image', desc: 'Shrink to a file size, from 200 KB to 2 MB.', group: 'Image', icon: <Minimize2 className={i} />, Component: makeMediaTool({ action: 'compress', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'img-rotate', title: 'Rotate image', desc: 'Turn left, right or upside down.', group: 'Image', icon: <RotateCcw className={i} />, Component: makeMediaTool({ action: 'rotate', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'img-edit', title: 'Edit image', desc: 'Black & white, mirror, flip, or remove location data.', group: 'Image', icon: <Contrast className={i} />, Component: makeMediaTool({ action: 'edit', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'img-icon', title: 'Make Windows icon', desc: 'Create a .ico file with sizes from 16 to 256 px.', group: 'Image', icon: <AppWindow className={i} />, Component: makeMediaTool({ action: 'icon', kinds: ['image'], multiple: false, what: 'an image' }) },
  { key: 'img-slideshow', title: 'Slideshow video', desc: 'Turn several images into an MP4 video.', group: 'Image', icon: <ImagePlay className={i} />, Component: makeMediaTool({ action: 'slideshow', kinds: ['image'], multiple: true, what: 'images' }) },
  { key: 'audio-convert', title: 'Convert audio', desc: 'Save as MP3, M4A, WAV, OGG or FLAC.', group: 'Music', icon: <Music className={i} />, Component: makeMediaTool({ action: 'audio', kinds: ['audio'], multiple: true, what: 'music or audio files' }) },
  { key: 'audio-tune', title: 'Tune audio', desc: 'Even out the volume, trim silence, speed up or slow down.', group: 'Music', icon: <AudioLines className={i} />, Component: makeMediaTool({ action: 'tune', kinds: ['audio'], multiple: true, what: 'music or audio files' }) },
  { key: 'video-convert', title: 'Convert video', desc: 'Save as MP4 or WebM.', group: 'Video', icon: <FileVideo className={i} />, Component: makeMediaTool({ action: 'video', kinds: ['video'], multiple: true, what: 'videos' }) },
  { key: 'video-compress', title: 'Compress video', desc: 'Make videos smaller: 720p, 1080p, 480p or tiny.', group: 'Video', icon: <Minimize2 className={i} />, Component: makeMediaTool({ action: 'compress', kinds: ['video'], multiple: true, what: 'videos' }) },
  { key: 'video-gif', title: 'Video to GIF', desc: 'Make an animated GIF.', group: 'Video', icon: <Sparkles className={i} />, Component: makeMediaTool({ action: 'gif', kinds: ['video'], multiple: false, what: 'a video' }) },
  { key: 'video-audio', title: 'Extract sound', desc: 'Save the sound from a video as MP3 and more.', group: 'Video', icon: <Volume2 className={i} />, Component: makeMediaTool({ action: 'audio', kinds: ['video'], multiple: true, what: 'videos' }) },
  { key: 'video-mute', title: 'Mute video', desc: 'Remove the sound from a video.', group: 'Video', icon: <VolumeX className={i} />, Component: makeMediaTool({ action: 'mute', kinds: ['video'], multiple: true, what: 'videos' }) },
  { key: 'video-rotate', title: 'Rotate video', desc: 'Turn a video left, right or upside down.', group: 'Video', icon: <RotateCw className={i} />, Component: makeMediaTool({ action: 'rotate', kinds: ['video'], multiple: true, what: 'videos' }) },
  { key: 'video-frames', title: 'Video frames', desc: 'Save a thumbnail or a picture every few seconds.', group: 'Video', icon: <Clapperboard className={i} />, Component: makeMediaTool({ action: 'frames', kinds: ['video'], multiple: false, what: 'a video' }) },
  { key: 'video-tune', title: 'Video sound & speed', desc: 'Even out the volume or change the speed.', group: 'Video', icon: <Film className={i} />, Component: makeMediaTool({ action: 'tune', kinds: ['video'], multiple: false, what: 'a video' }) }
]
