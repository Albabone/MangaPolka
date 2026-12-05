package ru.shelf.reader;

import com.github.junrar.Archive;
import com.github.junrar.ArchiveOptions;
import com.github.junrar.exception.RarException;
import com.github.junrar.rarfile.FileHeader;
import java.io.*;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

final class RarPages {
    private static final byte[] SIGNATURE={0x52,0x61,0x72,0x21,0x1A,0x07};
    private static final long PAGE_LIMIT=16L*1024*1024;

    private RarPages(){}

    static boolean isRar(File file)throws IOException{
        try(InputStream input=new BufferedInputStream(new FileInputStream(file))){
            for(byte expected:SIGNATURE)if(input.read()!=expected)return false;
            return true;
        }
    }

    static List<String> extract(File file,File destination,long max,BooleanSupplier cancelled,
        Function<String,String> extension,Function<String,String> natural)throws IOException{
        Map<String,String> names=new LinkedHashMap<>();
        long remaining=max;
        ArchiveOptions options=ArchiveOptions.builder().maxDictionarySize(32L*1024*1024).build();
        try(Archive archive=new Archive(file,options)){
            if(archive.isPasswordProtected())throw new IOException("CBR защищён паролем");
            if(archive.getMainHeader()!=null&&archive.getMainHeader().isMultiVolume())throw new IOException("Многотомные CBR не поддерживаются");
            List<FileHeader> entries=archive.getFileHeaders();
            if(entries.size()>2000)throw new IOException("В CBR больше 2000 записей");
            boolean solid=entries.stream().anyMatch(FileHeader::isSolid);
            for(FileHeader entry:entries){
                if(cancelled.getAsBoolean())throw new InterruptedIOException();
                if(entry.isSplitBefore()||entry.isSplitAfter())throw new IOException("Многотомные CBR не поддерживаются");
                if(entry.isDirectory()||entry.getRedirection()!=null)continue;
                String name=entry.getFileName().replace('\\','/');
                String ext=extension.apply(name);
                boolean page=!ext.isEmpty()&&!name.startsWith("__MACOSX/")&&!new File(name).getName().startsWith(".");
                if(!page&&!solid)continue;
                if(page&&names.size()>=1500)throw new IOException("В архиве больше 1500 изображений");
                long limit=Math.min(PAGE_LIMIT,remaining);
                if(entry.getFullUnpackSize()<0||entry.getFullUnpackSize()>limit)
                    throw new IOException("Превышен размер распакованного архива или страницы");
                String output=names.size()+"."+ext;
                try(OutputStream target=page?new FileOutputStream(new File(destination,output)):null){
                    BoundedOutput bounded=new BoundedOutput(target,limit,cancelled);
                    archive.extractFile(entry,bounded);
                    remaining-=bounded.count;
                }
                if(page)names.put(output,name);
            }
        }catch(RarException e){
            if(cancelled.getAsBoolean())throw new InterruptedIOException();
            throw new IOException("Не удалось распаковать CBR",e);
        }
        if(names.isEmpty())throw new IOException("В CBR нет поддерживаемых страниц");
        List<String> sorted=new ArrayList<>(names.keySet());
        sorted.sort(Comparator.comparing(key->natural.apply(names.get(key))));
        return sorted;
    }

    private static class BoundedOutput extends OutputStream {
        final OutputStream target;
        final long limit;
        final BooleanSupplier cancelled;
        long count;

        BoundedOutput(OutputStream target,long limit,BooleanSupplier cancelled){
            this.target=target;this.limit=limit;this.cancelled=cancelled;
        }
        private void take(int amount)throws IOException{
            if(cancelled.getAsBoolean())throw new InterruptedIOException();
            count+=amount;
            if(count>limit)throw new IOException("Превышен размер распакованной страницы");
        }
        @Override public void write(int value)throws IOException{
            take(1);
            if(target!=null)target.write(value);
        }
        @Override public void write(byte[] buffer,int offset,int size)throws IOException{
            take(size);
            if(target!=null)target.write(buffer,offset,size);
        }
    }
}
