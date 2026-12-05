package ru.shelf.reader;

import java.io.File;
import java.nio.file.Files;
import java.util.List;

public final class RarArchiveCheck {
    public static void main(String[] args)throws Exception{
        for(String path:args){
            File archive=new File(path);
            if(!RarPages.isRar(archive))throw new AssertionError(path);
            File destination=Files.createTempDirectory("mangashelf-rar").toFile();
            try{
                List<String> pages=RarPages.extract(archive,destination,1024*1024,
                    ()->false,name->name.toLowerCase(java.util.Locale.ROOT).endsWith(".txt")?"txt":"",name->name);
                if(pages.isEmpty())throw new AssertionError("Archive is empty");
                for(String page:pages){
                    if(!page.matches("[0-9]+\\.txt")||new File(destination,page).length()<=0)throw new AssertionError(page);
                }
                System.out.println(archive.getName()+" extracted "+pages.size()+" file(s)");
            }finally{
                for(File file:destination.listFiles())Files.delete(file.toPath());
                Files.delete(destination.toPath());
            }
        }
    }
}
