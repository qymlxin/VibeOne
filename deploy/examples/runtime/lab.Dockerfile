FROM scratch
COPY busybox /busybox
COPY index.html /www/index.html
USER 65532
ENTRYPOINT ["/busybox","httpd","-f","-p","8080","-h","/www"]
