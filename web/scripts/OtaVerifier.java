import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.Signature;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
class OtaVerifier {
 public static void main(String[] args)throws Exception{
  if(args.length!=2)throw new IllegalArgumentException("payload and signature paths required");
  char[] store=System.getenv("STUDENT_KEYSTORE_PASSWORD").toCharArray();
  try {
   KeyStore ks=KeyStore.getInstance(new File(System.getenv("STUDENT_KEYSTORE_PATH")),store);
   var certificate=ks.getCertificate(System.getenv("STUDENT_KEY_ALIAS"));
   if(certificate==null)throw new SecurityException("Certificate unavailable");
   var fingerprint=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
   if(!fingerprint.equals("a0741484437a9fb8f7965e80946c28797e5c3e33584361892d33dfd612a77115"))throw new SecurityException("Incorrect signing identity");
   var key=certificate.getPublicKey();
   Signature s=Signature.getInstance(key.getAlgorithm().equalsIgnoreCase("EC")?"SHA256withECDSA":"SHA256withRSA");
   s.initVerify(key);s.update(("StudentOTA-v1"+Character.toString((char)0)).getBytes(StandardCharsets.UTF_8));s.update(Files.readAllBytes(Path.of(args[0])));
   if(!s.verify(Base64.getDecoder().decode(Files.readString(Path.of(args[1])).trim())))throw new SecurityException("Invalid OTA signature");
   System.out.println("Verified embedded OTA with same APK certificate.");
  } finally { Arrays.fill(store,'\0'); }
 }
}
