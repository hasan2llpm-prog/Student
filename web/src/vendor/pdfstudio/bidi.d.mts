type Levels={levels:Uint8Array;paragraphs:{start:number;end:number;level:number}[]}
declare const make:()=>{getEmbeddingLevels(text:string,direction?:'ltr'|'rtl'):Levels;getReorderSegments(text:string,levels:Levels):number[][];getMirroredCharactersMap(text:string,levels:Levels):Map<number,string>}
export default make
