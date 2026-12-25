import java.io.File;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Arrays;
import java.util.Base64;
/** Sign the domain-separated preview manifest using the same authorized Android signing key.
 * The private key never leaves the CI keystore and is never copied to the update branch. */
class OtaSigner {
 public static void main(String[] args)throws Exception{
  if(args.length!=2)throw new IllegalArgumentException("payload and signature paths required");
  char[] store=System.getenv("STUDENT_KEYSTORE_PASSWORD").toCharArray(),pass=System.getenv("STUDENT_KEY_PASSWORD").toCharArray();
  try{
   KeyStore ks=KeyStore.getInstance(new File(System.getenv("STUDENT_KEYSTORE_PATH")),store);
   PrivateKey key=(PrivateKey)ks.getKey(System.getenv("STUDENT_KEY_ALIAS"),pass);
   if(key==null)throw new SecurityException("Signing alias unavailable");
   Signature s=Signature.getInstance(key.getAlgorithm().equalsIgnoreCase("EC")?"SHA256withECDSA":"SHA256withRSA");
   s.initSign(key);s.update(("StudentOTA-v1"+Character.toString((char)0)).getBytes(StandardCharsets.UTF_8));s.update(Files.readAllBytes(Path.of(args[0])));
   Files.writeString(Path.of(args[1]),Base64.getEncoder().encodeToString(s.sign()),StandardCharsets.US_ASCII);
  }finally{Arrays.fill(store,'\0');Arrays.fill(pass,'\0');}
 }
}
