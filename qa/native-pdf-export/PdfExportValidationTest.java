import java.nio.charset.StandardCharsets;
public class PdfExportValidationTest {
 private static final int MAX_BYTES=12*1024*1024;
 private static final int MAX_BASE64=((MAX_BYTES+2)/3)*4;
    static String filename(String raw){
        String s=(raw==null?"Student":raw).replaceAll("[\\p{Cntrl}\\p{Cf}\\\\/:*?\"<>|]"," ").trim();
        if(s.toLowerCase(java.util.Locale.ROOT).endsWith(".pdf"))s=s.substring(0,s.length()-4).trim();
        if(s.isEmpty()||s.equals(".")||s.equals(".."))s="Student";
        if(s.length()>76)s=s.substring(0,76).trim();
        if(!s.isEmpty()&&Character.isHighSurrogate(s.charAt(s.length()-1)))s=s.substring(0,s.length()-1);
        return (s.isEmpty()?"Student":s)+".pdf";
    }
    static byte[] pdfBytes(String s)throws IllegalArgumentException{
        if(s==null||s.isEmpty()||s.length()>MAX_BASE64||s.length()%4!=0||!s.matches("[A-Za-z0-9+/]+={0,2}"))throw new IllegalArgumentException("invalid_pdf");
        byte[] data=java.util.Base64.getDecoder().decode(s);
        if(data.length<12||data.length>MAX_BYTES||data[0]!='%'||data[1]!='P'||data[2]!='D'||data[3]!='F'||data[4]!='-')throw new IllegalArgumentException("invalid_pdf");
        int tail=Math.min(2048,data.length);
        if(!new String(data,data.length-tail,tail,StandardCharsets.US_ASCII).contains("%%EOF"))throw new IllegalArgumentException("invalid_pdf");
        return data;
    }

 public static void main(String[] args){
  if(!filename("../../x.pdf").equals(".. .. x.pdf"))throw new AssertionError(filename("../../x.pdf"));
  if(!filename("ملف الدرس.PDF").equals("ملف الدرس.pdf"))throw new AssertionError();
  if(filename("test\u0000name.pdf").contains("\u0000"))throw new AssertionError();
  String valid=java.util.Base64.getEncoder().encodeToString("%PDF-1.7\nbody\n%%EOF".getBytes(StandardCharsets.US_ASCII));
  if(pdfBytes(valid).length==0)throw new AssertionError();
  for(String bad:new String[]{"", "YWJjZA==", java.util.Base64.getEncoder().encodeToString("%PDF-1.7 without eof".getBytes(StandardCharsets.US_ASCII))}){
   try{pdfBytes(bad);throw new AssertionError("accepted invalid PDF");}catch(IllegalArgumentException ok){}
  }
  System.out.println("PASS: native export safe filename and PDF-only validation");
 }
}
