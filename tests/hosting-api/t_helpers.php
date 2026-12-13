<?php
function b64($s){return rtrim(strtr(base64_encode($s),'+/','-_'),'=');}
function tok($sub,$email='x@y.z',$ver=true,$aud='gen-lang-client-0499211734',$kid='kid1',$exp=null){
  $h=b64(json_encode(['alg'=>'RS256','kid'=>$kid,'typ'=>'JWT']));
  $c=b64(json_encode(['sub'=>$sub,'aud'=>$aud,'iss'=>"https://securetoken.google.com/$aud",'iat'=>time()-10,'exp'=>$exp??time()+3600,'email'=>$email,'email_verified'=>$ver]));
  openssl_sign("$h.$c",$sig,file_get_contents(__DIR__ . '/.run/key.pem'),OPENSSL_ALGO_SHA256); return "$h.$c.".b64($sig);}
function call($tok,$body,$extra=[]){
  $ch=curl_init('http://127.0.0.1:8090/index.php'); $hd=array_merge(['Content-Type: application/json'], preg_grep('/^Origin:/',$extra)?[]:['Origin: https://www.medtran.top'], $extra);
  if($tok) $hd[]="Authorization: Bearer $tok";
  curl_setopt_array($ch,[CURLOPT_RETURNTRANSFER=>true,CURLOPT_POST=>true,CURLOPT_POSTFIELDS=>json_encode($body),CURLOPT_HTTPHEADER=>$hd]);
  $r=curl_exec($ch); $c=curl_getinfo($ch,CURLINFO_HTTP_CODE); return [$c,json_decode($r,true)];}
$fail=0; function ok($name,$cond,$got=null){global $fail; echo ($cond?"PASS ":"FAIL ").$name.($cond?'':' => '.json_encode($got,JSON_UNESCAPED_UNICODE))."\n"; if(!$cond)$fail++;}
