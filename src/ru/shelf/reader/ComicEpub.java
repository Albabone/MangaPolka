package ru.shelf.reader;

import java.io.*;
import java.net.URI;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.zip.*;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.*;

final class ComicEpub {
    private static final long IMAGE_LIMIT=16L*1024*1024;
    private static final int XML_LIMIT=2*1024*1024;
    private ComicEpub(){}

    static final class Book {
        final String title;
        final List<String> pages;
        Book(String title,List<String> pages){this.title=title;this.pages=pages;}
    }

    static Book extract(ZipFile zip,File directory,long limit,BooleanSupplier cancelled)throws IOException{
        if(zip.getEntry("META-INF/encryption.xml")!=null||zip.getEntry("META-INF/rights.xml")!=null)
            throw new IOException("EPUB содержит сведения о шифровании или DRM.");
        Document container=parse(zip,"META-INF/container.xml");
        String packagePath=first(container,"rootfile").getAttribute("full-path");
        Document contents=parse(zip,packagePath);
        Map<String,String> manifest=new HashMap<>();
        Element section=first(contents,"manifest"),spine=first(contents,"spine");
        NodeList items=section.getElementsByTagNameNS("*","item");
        for(int i=0;i<items.getLength();i++){
            Element item=(Element)items.item(i);
            String path=relative(packagePath,item.getAttribute("href"));
            if(path!=null)manifest.put(item.getAttribute("id"),path);
        }
        LinkedHashSet<String> images=new LinkedHashSet<>();
        NodeList order=spine.getElementsByTagNameNS("*","itemref");
        if(order.getLength()>1500)throw new IOException("В книге больше 1500 разделов.");
        for(int i=0;i<order.getLength();i++){
            if(cancelled.getAsBoolean())throw new InterruptedIOException();
            Element ref=(Element)order.item(i);
            String path=manifest.get(ref.getAttribute("idref"));
            if(path==null)continue;
            if(imageExtension(path)!=null){images.add(path);continue;}
            if(!path.matches("(?i).*\\.(xhtml|html|htm|svg)$"))continue;
            Document page=parse(zip,path);
            NodeList nodes=page.getElementsByTagName("*");
            for(int j=0;j<nodes.getLength();j++){
                Element el=(Element)nodes.item(j);
                String tag=el.getLocalName();
                if(!"img".equals(tag)&&!"image".equals(tag))continue;
                String src="img".equals(tag)?el.getAttribute("src"):el.getAttribute("href");
                if(src.isEmpty())src=el.getAttributeNS("http://www.w3.org/1999/xlink","href");
                String image=relative(path,src);
                if(image!=null&&imageExtension(image)!=null&&zip.getEntry(image)!=null)images.add(image);
            }
            if(images.size()>1500)throw new IOException("В книге больше 1500 изображений.");
        }
        if(images.isEmpty())throw new IOException("Этот EPUB не содержит страниц-изображений.");
        List<String> pages=new ArrayList<>();
        long used=0;
        for(String path:images){
            ZipEntry entry=zip.getEntry(path);
            if(entry==null||entry.isDirectory())throw new IOException("Страница EPUB отсутствует.");
            String name=pages.size()+"."+imageExtension(path);
            try(InputStream input=zip.getInputStream(entry);OutputStream out=new FileOutputStream(new File(directory,name))){
                byte[] bytes=new byte[32768];
                long size=0;
                for(int n;(n=input.read(bytes))!=-1;){
                    if(cancelled.getAsBoolean())throw new InterruptedIOException();
                    size+=n;used+=n;
                    if(size>IMAGE_LIMIT||used>limit)throw new IOException("Превышен размер EPUB или отдельной страницы.");
                    out.write(bytes,0,n);
                }
            }
            pages.add(name);
        }
        NodeList titles=contents.getElementsByTagNameNS("*","title");
        String title=titles.getLength()>0?titles.item(0).getTextContent().replaceAll("\\s+"," ").trim():"";
        return new Book(title.length()>160?title.substring(0,160):title,pages);
    }

    private static String imageExtension(String file){
        int dot=file.lastIndexOf('.');
        if(dot<0)return null;
        String ext=file.substring(dot+1).toLowerCase(Locale.ROOT);
        return Arrays.asList("jpg","jpeg","png","webp","avif","gif").contains(ext)?ext:null;
    }

    private static String relative(String base,String href){
        try{
            URI uri=URI.create(href.replace(" ","%20"));
            if(href.isEmpty()||uri.isAbsolute()||uri.getRawAuthority()!=null)return null;
            URI local=new URI(null,null,"/"+base,null).resolve(uri).normalize();
            String path=local.getPath();
            if(path==null||!path.startsWith("/")||path.contains("/../")||path.contains("\\"))return null;
            return path.substring(1);
        }catch(Exception e){return null;}
    }

    private static Element first(Document doc,String name)throws IOException{
        NodeList elements=doc.getElementsByTagNameNS("*",name);
        if(elements.getLength()==0)throw new IOException("EPUB не содержит "+name+".");
        return (Element)elements.item(0);
    }

    private static Document parse(ZipFile zip,String path)throws IOException{
        ZipEntry entry=zip.getEntry(path);
        if(entry==null||entry.getSize()>XML_LIMIT)throw new IOException("Служебная разметка EPUB отсутствует или слишком велика.");
        try(InputStream input=zip.getInputStream(entry);ByteArrayOutputStream body=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];
            for(int n;(n=input.read(buf))!=-1;){
                if(body.size()+n>XML_LIMIT)throw new IOException("Слишком большая разметка EPUB.");
                body.write(buf,0,n);
            }
            String xml=body.toString("UTF-8");
            if(xml.indexOf(0)>=0)throw new IOException("Ожидается UTF-8 в разметке EPUB.");
            xml=xml.replaceFirst("^\\uFEFF","").replaceFirst("(?i)<!DOCTYPE\\s+html\\s*>","");
            if(java.util.regex.Pattern.compile("<!\\s*(?:DOCTYPE|ENTITY)",java.util.regex.Pattern.CASE_INSENSITIVE).matcher(xml).find())
                throw new IOException("Внешние определения EPUB не поддерживаются.");
            DocumentBuilderFactory factory=DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(true);
            factory.setExpandEntityReferences(false);
            return factory.newDocumentBuilder().parse(new org.xml.sax.InputSource(new StringReader(xml)));
        }catch(InterruptedIOException e){throw e;}
        catch(Exception e){throw new IOException("Не удалось прочитать разметку EPUB.",e);}
    }
}
