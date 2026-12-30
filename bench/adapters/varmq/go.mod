module bp-varmq-adapter

go 1.27

require github.com/goptics/varmq v0.0.0

require github.com/goptics/varmq/contract v0.10.0 // indirect

replace github.com/goptics/varmq => /data/workspace/bp-bench/candidates/varmq

replace github.com/goptics/varmq/contract => /data/workspace/bp-bench/candidates/varmq/contract
