type Box={minX:number;minY:number;maxX:number;maxY:number}
export type Glyph={id:number;codePoints:number[];advanceWidth:number;path:{toSVG():string}}
export type Font={postscriptName:string;unitsPerEm:number;ascent:number;descent:number;bbox:Box;hasGlyphForCodePoint(cp:number):boolean;layout(text:string,features?:string[],script?:string,language?:string,direction?:'rtl'|'ltr'):{glyphs:Glyph[];positions:{xAdvance:number;yAdvance:number;xOffset:number;yOffset:number}[]}}
declare const fontkit:{create(data:Uint8Array):Font}
export default fontkit
