declare function qrcode(typeNumber:0|1|2|3|4|5|6|7|8|9|10,quality:'L'|'M'|'Q'|'H'):{addData(value:string,mode?:'Byte'):void;make():void;getModuleCount():number;isDark(row:number,col:number):boolean}
export default qrcode
