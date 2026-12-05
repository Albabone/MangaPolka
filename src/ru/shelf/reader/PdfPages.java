package ru.shelf.reader;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import java.io.*;
import java.util.*;

final class PdfPages {
    private PdfPages(){}

    static List<String> index(File file)throws IOException{
        try(PdfRenderer pdf=open(file)){
            int count=pdf.getPageCount();
            if(count<1||count>1500)throw new IOException("PDF должен содержать от 1 до 1500 страниц.");
            List<String> names=new ArrayList<>();
            for(int i=0;i<count;i++)names.add(i+".pdf");
            return names;
        }
    }

    static synchronized InputStream image(File file,int page)throws IOException{
        try(PdfRenderer pdf=open(file)){
            if(page<0||page>=pdf.getPageCount())throw new IOException("Страница PDF не найдена.");
            try(PdfRenderer.Page item=pdf.openPage(page)){
                int w=item.getWidth(),h=item.getHeight();
                if(w<1||h<1)throw new IOException("У страницы PDF неверный размер.");
                float scale=Math.min(1250f/w,2200f/h);
                int width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
                Bitmap bitmap=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
                try(ByteArrayOutputStream result=new ByteArrayOutputStream()){
                    bitmap.eraseColor(Color.WHITE);
                    item.render(bitmap,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    if(!bitmap.compress(Bitmap.CompressFormat.JPEG,87,result))throw new IOException("Не удалось отрисовать страницу PDF.");
                    return new ByteArrayInputStream(result.toByteArray());
                }finally{bitmap.recycle();}
            }
        }
    }

    private static PdfRenderer open(File file)throws IOException{
        ParcelFileDescriptor fd=ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY);
        try{return new PdfRenderer(fd);}
        catch(SecurityException e){fd.close();throw new IOException("PDF защищён паролем или шифрованием.",e);}
        catch(IOException|RuntimeException e){fd.close();throw e;}
    }
}
