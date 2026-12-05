package ru.shelf.reader;

import java.io.*;
import java.nio.file.Files;
import java.util.zip.ZipFile;

public final class EpubArchiveCheck {
    public static void main(String[] args)throws Exception{
        File directory=Files.createTempDirectory("mangashelf-epub").toFile();
        try(ZipFile zip=new ZipFile(args[0])){
            ComicEpub.Book result=ComicEpub.extract(zip,directory,10*1024*1024,()->false);
            if(!"Bound by Law?".equals(result.title)||result.pages.size()!=2)throw new AssertionError(result.title);
            if(!"0.jpg".equals(result.pages.get(0))||!"1.jpg".equals(result.pages.get(1)))throw new AssertionError(result.pages);
            for(String file:result.pages){
                byte[] bytes=Files.readAllBytes(new File(directory,file).toPath());
                if(bytes.length<10000||bytes[0]!=(byte)0xff||bytes[1]!=(byte)0xd8)throw new AssertionError(file);
            }
            System.out.println("EPUB: decoded OPF title and extracted two source JPEGs in spine order.");
        }finally{
            for(File child:directory.listFiles())Files.delete(child.toPath());
            Files.delete(directory.toPath());
        }
        try(ZipFile zip=new ZipFile(args[1])){
            ComicEpub.extract(zip,directory,10*1024*1024,()->false);
            throw new AssertionError("DRM marker was accepted");
        }catch(IOException expected){
            if(!expected.getMessage().contains("DRM"))throw expected;
            System.out.println("EPUB marked as encrypted: refused.");
        }
    }
}
