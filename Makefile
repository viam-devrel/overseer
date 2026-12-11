
GO_BUILD_ENV :=
GO_BUILD_FLAGS :=
MODULE_BINARY := bin/overseer
ENTRYPOINT := dist/index.html

ifeq ($(VIAM_TARGET_OS), windows)
	GO_BUILD_ENV += GOOS=windows GOARCH=amd64
	GO_BUILD_FLAGS := -tags no_cgo
	MODULE_BINARY = bin/overseer.exe
endif

.DEFAULT_GOAL := all

$(MODULE_BINARY): Makefile go.mod *.go cmd/module/*.go $(ENTRYPOINT)
	$(GO_BUILD_ENV) go build $(GO_BUILD_FLAGS) -o $(MODULE_BINARY) cmd/module/main.go

$(ENTRYPOINT): package.json index.html main.js auth.js style.css
	npm run build

lint:
	gofmt -s -w .

update:
	go get go.viam.com/rdk@latest
	go get github.com/erh/vmodutils@latest
	go mod tidy

test:
	go test ./...

module.tar.gz: meta.json $(MODULE_BINARY) $(ENTRYPOINT)
ifeq ($(VIAM_TARGET_OS), windows)
	jq '.entrypoint = "./bin/overseer.exe"' meta.json > temp.json && mv temp.json meta.json
else
	strip $(MODULE_BINARY)
endif
	tar czf $@ --exclude=node_modules meta.json $(MODULE_BINARY) dist
ifeq ($(VIAM_TARGET_OS), windows)
	git checkout meta.json
endif

module: test module.tar.gz

all: test module.tar.gz

setup:
	npm ci
	go get github.com/erh/vmodutils@latest
	go mod tidy

clean:
	rm -rf bin module.tar.gz
